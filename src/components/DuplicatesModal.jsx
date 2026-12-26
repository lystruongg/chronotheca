import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import {
  formatDuration,
  formatFileSize,
  formatResolutionBadge,
} from '../utils/format'
import { Icon } from './Icons'

export function DuplicatesModal({ onClose, onResolved }) {
  const [includeDisk, setIncludeDisk] = useState(true)
  const [scanning, setScanning] = useState(true)
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [filterType, setFilterType] = useState('all') // 'all' | 'exact' | 'similar' | 'size'

  // Per-group keep choice (groupId -> itemKey) and checked removal keys
  const [keepMap, setKeepMap] = useState({})
  const [removeKeys, setRemoveKeys] = useState(new Set())
  const [mergeMetadata, setMergeMetadata] = useState(true)
  const [deleteFiles, setDeleteFiles] = useState(true)
  const [confirmDiskDelete, setConfirmDiskDelete] = useState(false)
  const [resolving, setResolving] = useState(false)

  const runScan = useCallback(async (scanDisk = includeDisk) => {
    setScanning(true)
    setError('')
    setConfirmDiskDelete(false)
    try {
      const data = await api.scanDuplicates({ includeDisk: scanDisk })
      setReport(data)
      const nextKeep = {}
      const nextRemove = new Set()
      for (const grp of data.groups || []) {
        nextKeep[grp.id] = grp.recommendedKeepKey
        for (const item of grp.items) {
          if (item.itemKey !== grp.recommendedKeepKey) {
            nextRemove.add(item.itemKey)
          }
        }
      }
      setKeepMap(nextKeep)
      setRemoveKeys(nextRemove)
    } catch (err) {
      setError(err.message || 'Quét trùng lặp thất bại')
    } finally {
      setScanning(false)
    }
  }, [includeDisk])

  useEffect(() => {
    let cancelled = false
    api
      .scanDuplicates({ includeDisk: true })
      .then((data) => {
        if (cancelled) return
        setReport(data)
        const nextKeep = {}
        const nextRemove = new Set()
        for (const grp of data.groups || []) {
          nextKeep[grp.id] = grp.recommendedKeepKey
          for (const item of grp.items) {
            if (item.itemKey !== grp.recommendedKeepKey) {
              nextRemove.add(item.itemKey)
            }
          }
        }
        setKeepMap(nextKeep)
        setRemoveKeys(nextRemove)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Quét trùng lặp thất bại')
      })
      .finally(() => {
        if (!cancelled) setScanning(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const visibleGroups = useMemo(() => {
    const groups = report?.groups || []
    if (filterType === 'all') return groups
    return groups.filter((g) => g.matchType === filterType)
  }, [report, filterType])

  const selectedStats = useMemo(() => {
    let count = 0
    let bytes = 0
    let hasDiskOnly = false
    for (const grp of report?.groups || []) {
      const kept = keepMap[grp.id]
      for (const item of grp.items) {
        if (item.itemKey !== kept && removeKeys.has(item.itemKey)) {
          count += 1
          bytes += Number(item.fileSize) || 0
          if (item.isUnindexedDiskFile) hasDiskOnly = true
        }
      }
    }
    return { count, bytes, hasDiskOnly }
  }, [report, keepMap, removeKeys])

  const handleChooseKeep = (group, itemKey) => {
    const prevKept = keepMap[group.id]
    setKeepMap((prev) => ({ ...prev, [group.id]: itemKey }))
    setRemoveKeys((prev) => {
      const next = new Set(prev)
      next.delete(itemKey)
      if (prevKept && prevKept !== itemKey) {
        next.add(prevKept)
      }
      return next
    })
  }

  const toggleRemoveItem = (itemKey) => {
    setRemoveKeys((prev) => {
      const next = new Set(prev)
      if (next.has(itemKey)) next.delete(itemKey)
      else next.add(itemKey)
      return next
    })
  }

  const handleResolve = async () => {
    if (selectedStats.count === 0) return
    if (deleteFiles && !confirmDiskDelete) return
    setResolving(true)
    setError('')
    try {
      const actions = []
      for (const grp of report?.groups || []) {
        const keepKey = keepMap[grp.id]
        const keepItem = grp.items.find((i) => i.itemKey === keepKey)
        const removeVideoIds = []
        const removeDiskPaths = []

        for (const item of grp.items) {
          if (item.itemKey === keepKey || !removeKeys.has(item.itemKey)) continue
          if (item.isUnindexedDiskFile) {
            removeDiskPaths.push(item.storagePath)
          } else if (item.id) {
            removeVideoIds.push(item.id)
          }
        }

        if (removeVideoIds.length > 0 || removeDiskPaths.length > 0) {
          actions.push({
            keepVideoId: keepItem && !keepItem.isUnindexedDiskFile ? keepItem.id : '',
            removeVideoIds,
            removeDiskPaths,
          })
        }
      }

      const res = await api.resolveDuplicates({
        actions,
        deleteFiles,
        mergeMetadata,
      })

      const totalRemoved = (res.removedLibraryCount || 0) + (res.removedDiskCount || 0)
      const msg =
        deleteFiles && res.freedBytes > 0
          ? `Đã dọn ${totalRemoved} bản trùng vào Thùng rác (giải phóng ${formatFileSize(res.freedBytes)})`
          : `Đã dọn ${totalRemoved} bản trùng khỏi thư viện`

      onResolved?.(msg)
      await runScan(includeDisk)
    } catch (err) {
      setError(err.message || 'Dọn trùng lặp thất bại')
    } finally {
      setResolving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !resolving && onClose()}>
      <div className="modal-panel dup-modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Quét &amp; Dọn video trùng lặp</h2>
            <p>
              Phát hiện 3 cấp: trùng 100% mã tệp, trùng nội dung khác độ phân giải (720p vs 1080p) và trùng dung lượng khác tên
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={resolving}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="dup-toolbar">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={includeDisk}
              onChange={(e) => {
                const next = e.target.checked
                setIncludeDisk(next)
                runScan(next)
              }}
              disabled={scanning || resolving}
            />
            <span>Quét cả tệp trùng nằm trên ổ đĩa trong thư mục đã liên kết</span>
          </label>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => runScan(includeDisk)}
            disabled={scanning || resolving}
          >
            <Icon name="refresh" size={14} /> {scanning ? 'Đang quét...' : 'Quét lại'}
          </button>
        </div>

        {error && <div className="alert-error">{error}</div>}

        {scanning ? (
          <div className="dup-empty-state">
            <Icon name="copy" size={28} />
            <strong>Đang đối chiếu mã vân tay, thời lượng và tiêu đề...</strong>
          </div>
        ) : !report || report.groupCount === 0 ? (
          <div className="dup-empty-state">
            <Icon name="check" size={30} />
            <strong>Kho Chronotheca hoàn toàn sạch — không phát hiện video trùng lặp!</strong>
            <span>Đã kiểm tra {report?.scannedVideos || 0} video trong thư viện.</span>
          </div>
        ) : (
          <>
            <div className="dup-summary-bar">
              <div>
                Tìm thấy <strong>{report.groupCount} nhóm trùng</strong> ({report.totalDuplicateItems}{' '}
                bản thừa) • Có thể giải phóng{' '}
                <strong>{formatFileSize(report.totalReclaimableBytes)}</strong>
              </div>
              <div className="dup-filter-pills">
                {[
                  { id: 'all', label: 'Tất cả' },
                  { id: 'exact', label: 'Trùng 100%' },
                  { id: 'similar', label: 'Khác chất lượng' },
                  { id: 'size', label: 'Cùng dung lượng' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`sidebar-tag-pill ${filterType === tab.id ? 'is-active' : ''}`}
                    onClick={() => setFilterType(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="dup-group-list">
              {visibleGroups.map((grp) => {
                const keptKey = keepMap[grp.id]
                return (
                  <section key={grp.id} className="dup-group-card">
                    <header className="dup-group-head">
                      <div>
                        <span className={`dup-type-badge is-${grp.matchType}`}>
                          {grp.matchLabel}
                        </span>
                        <span className="dup-reason">{grp.reason}</span>
                      </div>
                      <span className="timeline-meta">
                        Tiết kiệm ~{formatFileSize(grp.reclaimableBytes)}
                      </span>
                    </header>

                    <div className="dup-items">
                      {grp.items.map((item) => {
                        const isKept = item.itemKey === keptKey
                        const isMarkedRemove = !isKept && removeKeys.has(item.itemKey)
                        const resBadge = formatResolutionBadge(item.width, item.height)

                        return (
                          <div
                            key={item.itemKey}
                            className={`dup-item-row ${isKept ? 'is-kept' : ''} ${
                              isMarkedRemove ? 'is-remove' : ''
                            }`}
                          >
                            <div className="dup-item-check">
                              {isKept ? (
                                <span className="dup-keep-pill" title="Bản được giữ lại">
                                  ★ Giữ
                                </span>
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={isMarkedRemove}
                                  onChange={() => toggleRemoveItem(item.itemKey)}
                                  aria-label="Chọn xóa bản trùng này"
                                />
                              )}
                            </div>

                            <div className="dup-item-thumb">
                              {item.thumbnailUrl ? (
                                <img src={item.thumbnailUrl} alt="" />
                              ) : (
                                <Icon name="film" size={16} />
                              )}
                            </div>

                            <div className="dup-item-info">
                              <div className="dup-item-title-line">
                                <strong title={item.title}>{item.title}</strong>
                                {resBadge && <span className="badge-res">{resBadge}</span>}
                                {item.isRecommended && (
                                  <span className="badge-synced">Khuyên giữ</span>
                                )}
                                {item.isUnindexedDiskFile && (
                                  <span className="badge-linked">Trên ổ đĩa</span>
                                )}
                              </div>
                              <div className="video-meta-line">
                                <span>{formatFileSize(item.fileSize)}</span>
                                {item.duration > 0 && (
                                  <>
                                    <span>•</span>
                                    <span>{formatDuration(item.duration)}</span>
                                  </>
                                )}
                                {item.bookmarkCount > 0 && (
                                  <>
                                    <span>•</span>
                                    <span>{item.bookmarkCount} mốc</span>
                                  </>
                                )}
                              </div>
                              <div className="dup-item-path" title={item.storagePath}>
                                {item.storagePath}
                              </div>
                            </div>

                            <div className="dup-item-actions">
                              {!isKept && !item.isUnindexedDiskFile && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-xs"
                                  onClick={() => handleChooseKeep(grp, item.itemKey)}
                                >
                                  Giữ bản này
                                </button>
                              )}
                              <button
                                type="button"
                                className="icon-btn"
                                title="Mở thư mục chứa tệp"
                                onClick={() =>
                                  api.revealLocalPath(item.storagePath).catch(() => {})
                                }
                              >
                                <Icon name="folderOpen" size={15} />
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </section>
                )
              })}
            </div>

            <div className="dup-resolve-bar">
              <div className="dup-resolve-opts">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={mergeMetadata}
                    onChange={(e) => setMergeMetadata(e.target.checked)}
                  />
                  <span>Tự gộp Bộ sưu tập, Tag, Mốc thời gian &amp; Phụ đề sang bản giữ lại</span>
                </label>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={deleteFiles}
                    onChange={(e) => {
                      setDeleteFiles(e.target.checked)
                      setConfirmDiskDelete(false)
                    }}
                  />
                  <span>
                    Xóa luôn tệp gốc trùng vào Thùng rác Windows (giải phóng{' '}
                    <strong>{formatFileSize(selectedStats.bytes)}</strong>)
                  </span>
                </label>

                {deleteFiles && selectedStats.count > 0 && (
                  <label className="checkbox-row" style={{ color: 'var(--danger)', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={confirmDiskDelete}
                      onChange={(e) => setConfirmDiskDelete(e.target.checked)}
                    />
                    <span>
                      Xác nhận chuyển {selectedStats.count} tệp trùng vào Thùng rác Windows
                    </span>
                  </label>
                )}
              </div>

              <div className="btn-row">
                <button type="button" className="btn btn-secondary" onClick={onClose} disabled={resolving}>
                  Đóng
                </button>
                <button
                  type="button"
                  className={`btn ${deleteFiles ? 'btn-danger' : 'btn-primary'}`}
                  disabled={
                    resolving ||
                    selectedStats.count === 0 ||
                    (deleteFiles && !confirmDiskDelete)
                  }
                  onClick={handleResolve}
                >
                  <Icon name="trash" size={14} />
                  {resolving
                    ? 'Đang dọn...'
                    : `Dọn ${selectedStats.count} bản trùng`}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
