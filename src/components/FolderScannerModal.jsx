import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { formatDateShort } from '../utils/format'
import { Icon } from './Icons'

function looksLikeMtpPath(raw) {
  const s = String(raw || '').trim()
  if (!s || /^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s)) return false
  return (
    /^(this pc|my computer|computer|máy tính này|may tinh nay|pc)\\/i.test(s) ||
    (/internal storage|apple iphone|dcim/i.test(s) && s.includes('\\'))
  )
}

export function FolderScannerModal({
  collections = [],
  defaultCollectionId = '',
  onClose,
  onScanned,
  onOpenMobileConnect,
}) {
  const [folderPath, setFolderPath] = useState('')
  const [localDestDir, setLocalDestDir] = useState('')
  // '' = none (safe default), '__auto__' = auto-create by folder name, otherwise specific collection id
  const [collectionTarget, setCollectionTarget] = useState(() => defaultCollectionId || '')
  const [folders, setFolders] = useState([])
  const [mtpDevices, setMtpDevices] = useState(null)
  const [loadingMtp, setLoadingMtp] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .listFolders()
      .then((data) => setFolders(data.folders || []))
      .catch(() => {})
  }, [])

  const isMtp = looksLikeMtpPath(folderPath)

  const runScan = async (targetPath, overrideColId = null, isRescan = false) => {
    const clean = (targetPath || folderPath).trim()
    if (!clean) return
    setScanning(true)
    setError('')
    setResult(null)
    try {
      const effectiveTarget = overrideColId !== null ? overrideColId : collectionTarget
      const isAuto = !isRescan && effectiveTarget === '__auto__'
      const targetCollectionId = effectiveTarget === '__auto__' ? '' : effectiveTarget

      const res = await api.scanFolder(clean, {
        autoCreateCollection: isAuto,
        targetCollectionId,
        isRescan,
        localDestDir: !isRescan && looksLikeMtpPath(clean) ? localDestDir.trim() : '',
      })
      setResult(res)
      setFolders(res.folders || [])
      if (!targetPath) setFolderPath('')
      onScanned?.()
    } catch (err) {
      const msg = err.message || 'Không thể quét thư mục'
      if (looksLikeMtpPath(clean) && msg.includes('Không tìm thấy thư mục trên máy tính')) {
        setError(
          'Máy chủ backend cũ vẫn đang chạy chưa nạp tính năng nhập điện thoại. Hãy bấm Ctrl + C ở terminal rồi chạy lại "npm run dev" nhé!',
        )
      } else {
        setError(msg)
      }
    } finally {
      setScanning(false)
    }
  }

  const handleBrowseFolder = async () => {
    setError('')
    try {
      const res = await api.pickNativeFolder({ initialDir: folderPath })
      if (!res.cancelled && res.folderPath) {
        setFolderPath(res.folderPath)
      }
    } catch (err) {
      setError(err.message || 'Không mở được hộp thoại chọn thư mục')
    }
  }

  const handleBrowseLocalDest = async () => {
    setError('')
    try {
      const res = await api.pickNativeFolder({ initialDir: localDestDir })
      if (!res.cancelled && res.folderPath) {
        setLocalDestDir(res.folderPath)
      }
    } catch (err) {
      setError(err.message || 'Không mở được hộp thoại chọn thư mục lưu')
    }
  }

  const handleDetectPhones = async () => {
    setLoadingMtp(true)
    setError('')
    try {
      const res = await api.listMtpDevices()
      setMtpDevices(res.devices || [])
    } catch (err) {
      setError(err.message || 'Không kiểm tra được thiết bị điện thoại')
    } finally {
      setLoadingMtp(false)
    }
  }

  const removeFolder = async (id) => {
    await api.deleteFolder(id)
    setFolders((prev) => prev.filter((f) => f.id !== id))
  }

  const collectionMap = new Map(collections.map((c) => [c.id, c]))
  const selectedCol =
    collectionTarget && collectionTarget !== '__auto__'
      ? collectionMap.get(collectionTarget) || null
      : null

  const effectiveMtpDest =
    localDestDir.trim() ||
    (selectedCol?.linkedFolderPath && selectedCol?.folderExists ? selectedCol.linkedFolderPath : '')
  const mtpMissingDest = isMtp && !effectiveMtpDest

  return (
    <div className="modal-backdrop" onClick={() => !scanning && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>
              {selectedCol
                ? `Quét thư mục vào "${selectedCol.name}"`
                : 'Quét thư mục cục bộ & Điện thoại'}
            </h2>
            <p>
              Liên kết trực tiếp thư mục trên máy/NAS hoặc nhập clip từ iPhone / Android đang cắm cáp USB
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={scanning}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault()
            runScan(folderPath)
          }}
        >
          <div className="folder-form">
            <input
              type="text"
              className="text-input"
              placeholder="Ví dụ: G:\film hoặc This PC\Apple iPhone\Internal Storage\196912__"
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              disabled={scanning}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleBrowseFolder}
              disabled={scanning}
              title="Mở hộp thoại Windows để chọn thư mục trên máy"
            >
              <Icon name="folderOpen" size={16} /> Chọn...
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={scanning || !folderPath.trim() || mtpMissingDest}
              title={mtpMissingDest ? 'Hãy chọn thư mục lưu trên máy tính trước khi nhập' : undefined}
            >
              <Icon name="folder" size={16} />
              {scanning ? (isMtp ? 'Đang chép...' : 'Đang quét...') : isMtp ? 'Nhập' : 'Quét'}
            </button>
          </div>

          <div className="mtp-detect-row">
            <button
              type="button"
              className="btn btn-rose btn-xs"
              onClick={handleDetectPhones}
              disabled={loadingMtp || scanning}
            >
              <Icon name="hardDrive" size={13} />
              {loadingMtp ? 'Đang dò thiết bị...' : 'Dò iPhone / Android đang cắm cáp'}
            </button>
            <span className="muted-note" style={{ fontSize: 11.5 }}>
              Hỗ trợ dán trực tiếp đường dẫn <code>This PC\Apple iPhone\...</code>
            </span>
          </div>

          {mtpDevices !== null && (
            <div className="mtp-devices-box">
              {mtpDevices.length === 0 ? (
                <p className="muted-note" style={{ fontSize: 12 }}>
                  Chưa thấy điện thoại nào. Hãy cắm cáp USB, mở khóa màn hình điện thoại và chọn{' '}
                  <strong>Tin cậy (Trust)</strong> / <strong>Truyền tệp (File Transfer)</strong> rồi bấm dò lại.
                </p>
              ) : (
                mtpDevices.map((dev) => (
                  <div key={dev.path} className="mtp-device-item">
                    <strong>{dev.name}</strong>
                    <div className="mtp-folder-chips">
                      {(dev.folders || []).length === 0 ? (
                        <button
                          type="button"
                          className="filter-chip"
                          onClick={() => setFolderPath(dev.path)}
                        >
                          {dev.path}
                        </button>
                      ) : (
                        dev.folders.map((sub) => (
                          <button
                            key={sub.path}
                            type="button"
                            className={`filter-chip ${folderPath === sub.path ? 'is-active' : ''}`}
                            onClick={() => setFolderPath(sub.path)}
                            title={sub.path}
                          >
                            {sub.name}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {isMtp && (
            <div className="mtp-dest-box">
              <div className="mtp-dest-title" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Icon name="info" size={14} /> Chế độ nhập từ điện thoại (MTP)
                </span>
                {onOpenMobileConnect && (
                  <button
                    type="button"
                    className="inline-col-link"
                    style={{ fontSize: 11.5 }}
                    onClick={() => {
                      onClose()
                      onOpenMobileConnect()
                    }}
                  >
                    Dùng Wi-Fi + QR (không cần cáp) →
                  </button>
                )}
              </div>
              <p className="muted-note" style={{ fontSize: 12 }}>
                iOS/MTP khóa chỉ-đọc qua cáp USB Windows nên không thể phát hay sửa trực tiếp trên điện thoại. Chronotheca <strong>không tự xả rác vào ổ C</strong> — hãy chọn thư mục lưu thật trên máy tính (hoặc chọn Bộ sưu tập đã gắn thư mục gốc).
              </p>
              <div className="folder-form" style={{ marginTop: 4 }}>
                <input
                  type="text"
                  className="text-input"
                  placeholder={
                    selectedCol?.linkedFolderPath && selectedCol?.folderExists
                      ? `Tự động lưu vào bộ "${selectedCol.name}": ${selectedCol.linkedFolderPath}`
                      : 'Bắt buộc chọn nơi lưu (vd: G:\\film hoặc E:\\Clips)...'
                  }
                  value={localDestDir}
                  onChange={(e) => setLocalDestDir(e.target.value)}
                  disabled={scanning}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                  onClick={handleBrowseLocalDest}
                  disabled={scanning}
                >
                  <Icon name="folderOpen" size={14} /> Nơi lưu...
                </button>
              </div>
            </div>
          )}

          <label className="field-label">
            <span>Đích đến Bộ sưu tập khi quét</span>
            <select
              className="text-input"
              value={collectionTarget}
              onChange={(e) => setCollectionTarget(e.target.value)}
              disabled={scanning}
            >
              <option value="">Không gắn vào bộ sưu tập nào (chỉ thêm vào Thư viện chung)</option>
              <option value="__auto__">
                Tự tạo / khớp bộ sưu tập theo tên thư mục gốc
              </option>
              {collections.length > 0 && (
                <optgroup label="Quét trực tiếp vào bộ sưu tập có sẵn">
                  {collections.map((col) => (
                    <option key={col.id} value={col.id}>
                      {col.name} ({col.videoCount} video)
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        </form>

        {error && <div className="alert-error">{error}</div>}

        {result && (
          <div className="alert-success">
            {result.fromMtp ? (
              <>
                Đã nhập từ điện thoại (<strong>{result.mtpSourcePath}</strong>): tìm thấy{' '}
                {result.mtpFoundVideos} clip, chép mới <strong>{result.mtpCopied}</strong> (bỏ qua{' '}
                {result.mtpSkippedExisting} đã có), lưu tại <code>{result.folderPath}</code> — thêm vào kho{' '}
                <strong>{result.added}</strong> video
                {result.collection ? `, gắn vào bộ "${result.collection.name}"` : ''}.
              </>
            ) : (
              <>
                Đã quét <strong>{result.folderPath}</strong>: tìm thấy {result.totalFound} video, thêm mới{' '}
                <strong>{result.added}</strong>, bỏ qua {result.skipped} trùng lặp
                {result.collection ? `, đã gom vào bộ sưu tập "${result.collection.name}"` : ''}
                {result.subtitlesImported > 0 ? `, tự gắn ${result.subtitlesImported} phụ đề` : ''}.
              </>
            )}
          </div>
        )}

        <div className="folder-list">
          <div className="section-mini-title">Thư mục đang liên kết &amp; theo dõi ({folders.length})</div>
          {folders.length === 0 ? (
            <p className="muted-note">
              Chưa có thư mục nào. Hệ thống tự nhận phụ đề .srt / .vtt cùng tên đặt cạnh tệp video.
            </p>
          ) : (
            folders.map((folder) => {
              const linkedCol = folder.default_collection_id
                ? collectionMap.get(folder.default_collection_id)
                : null
              return (
                <div key={folder.id} className="folder-item">
                  <div className="folder-item-meta">
                    <strong>{folder.folder_path}</strong>
                    <span className="folder-item-sub">
                      {folder.video_count} video • Quét lần cuối: {formatDateShort(folder.last_scanned_at)}
                      {linkedCol && (
                        <>
                          {' '}•{' '}
                          <span className="folder-col-chip">
                            <span className="col-dot" style={{ background: linkedCol.color }} />
                            {linkedCol.name}
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                  <div className="folder-item-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        runScan(folder.folder_path, folder.default_collection_id || '', true)
                      }
                      disabled={scanning}
                    >
                      <Icon name="refresh" size={14} /> Quét lại
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Gỡ khỏi danh sách"
                      onClick={() => removeFolder(folder.id)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
