import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { formatFileSize } from '../utils/format'
import { Icon } from './Icons'

export function TransferToDriveModal({
  videos = [],
  onBeforeTransfer,
  onTransferred,
  onClose,
}) {
  const count = videos.length
  const singleVideo = count === 1 ? videos[0] : null
  const totalSize = videos.reduce((sum, v) => sum + (Number(v.fileSize) || 0), 0)
  const internalCopiesCount = videos.filter((v) => v.sourceType === 'uploaded').length

  const [destDir, setDestDir] = useState('')
  const [recentDirs, setRecentDirs] = useState([])
  const [mode, setMode] = useState('move') // 'move' | 'copy'
  const [organizeBy, setOrganizeBy] = useState('flat') // 'flat' | 'year_month' | 'category'
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api
      .getSettings()
      .then((res) => {
        if (cancelled) return
        const s = res.settings || {}
        const recents = Array.isArray(s.recentArchiveDirs) ? s.recentArchiveDirs : []
        setRecentDirs(recents)
        if (s.iphoneDefaultDestDir && s.iphoneDefaultDestExists) {
          setDestDir(s.iphoneDefaultDestDir)
        } else if (recents.length > 0) {
          setDestDir(recents[0])
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const handleBrowseFolder = async () => {
    if (picking || busy) return
    setPicking(true)
    setError('')
    try {
      const res = await api.pickNativeFolder({ initialDir: destDir || '' })
      if (!res.cancelled && res.folderPath) {
        setDestDir(res.folderPath)
      }
    } catch (err) {
      setError(err.message || 'Không mở được hộp thoại chọn thư mục')
    } finally {
      setPicking(false)
    }
  }

  const sampleVideo = singleVideo || videos[0] || null
  const previewPath = (() => {
    const base = destDir.trim().replace(/[\\/]+$/, '')
    if (!base) return ''
    const sampleName = sampleVideo?.filename || 'video.mp4'
    if (organizeBy === 'year_month') {
      const d =
        sampleVideo?.recordedAt && !Number.isNaN(Date.parse(sampleVideo.recordedAt))
          ? new Date(sampleVideo.recordedAt)
          : new Date()
      const yyyy = String(d.getFullYear())
      const mm = String(d.getMonth() + 1).padStart(2, '0')
      return `${base}\\${yyyy}\\${mm}\\${sampleName}`
    }
    if (organizeBy === 'category') {
      const catName = sampleVideo?.category?.name || 'Khác'
      return `${base}\\${catName}\\${sampleName}`
    }
    return `${base}\\${sampleName}`
  })()

  const handleConfirm = async () => {
    const cleanDest = destDir.trim()
    if (!cleanDest || count === 0 || busy) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'move' && typeof onBeforeTransfer === 'function') {
        await onBeforeTransfer()
      }
      const res = await api.transferVideosToFolder({
        videoIds: videos.map((v) => v.id),
        destDir: cleanDest,
        mode,
        organizeBy,
      })

      const parts = []
      if (res.transferredCount > 0) {
        parts.push(
          mode === 'move'
            ? `Đã chuyển ${res.transferredCount} video sang "${res.destDir}" (${formatFileSize(res.freedBytes)})`
            : `Đã sao lưu ${res.transferredCount} video sang "${res.destDir}"`,
        )
      }
      if (res.skippedAlreadyInPlace > 0) {
        parts.push(`${res.skippedAlreadyInPlace} video đã nằm sẵn trong thư mục đích`)
      }
      if (res.failed?.length > 0) {
        parts.push(`${res.failed.length} video gặp lỗi`)
      }
      onTransferred?.(parts.join(' • ') || 'Hoàn tất xử lý tệp')
      onClose()
    } catch (err) {
      setError(err.message || 'Không thể lưu video sang ổ đĩa')
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" style={{ zIndex: 66 }} onClick={() => !busy && onClose()}>
      <div className="modal-panel" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>
              {count > 1 ? `Lưu / Chuyển ${count} video sang ổ đĩa` : 'Lưu / Chuyển video sang ổ đĩa'}
            </h2>
            <p>
              Tổng dung lượng: <strong>{formatFileSize(totalSize)}</strong>
              {internalCopiesCount > 0
                ? ` • có ${internalCopiesCount} bản đang nằm trong kho nội bộ (ổ C)`
                : ''}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy}>
            <Icon name="close" size={18} />
          </button>
        </header>

        {singleVideo ? (
          <div className="delete-target-card">
            <div className="delete-target-thumb">
              {singleVideo.thumbnailUrl ? (
                <img src={singleVideo.thumbnailUrl} alt="" />
              ) : (
                <Icon name="film" size={20} />
              )}
            </div>
            <div className="delete-target-info">
              <strong title={singleVideo.title}>{singleVideo.title}</strong>
              <span title={singleVideo.storagePath}>
                Hiện tại: {singleVideo.storagePath || singleVideo.filename}
              </span>
            </div>
          </div>
        ) : (
          <div className="delete-batch-preview">
            {videos.slice(0, 4).map((v) => (
              <div key={v.id} className="delete-batch-item">
                <span className="truncate">{v.title}</span>
                <em>{formatFileSize(v.fileSize)}</em>
              </div>
            ))}
            {count > 4 && <div className="muted-note">...và {count - 4} video khác</div>}
          </div>
        )}

        {/* Destination Folder Picker */}
        <div className="field-label">
          <span>Thư mục / Ổ đĩa đích (D:\, E:\, USB rời, NAS...)</span>
          <div className="drive-picker-row">
            <input
              type="text"
              className="text-input"
              placeholder="Ví dụ: D:\Videos\Archive hoặc G:\Backup..."
              value={destDir}
              onChange={(e) => setDestDir(e.target.value)}
              disabled={busy}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleBrowseFolder}
              disabled={picking || busy}
            >
              <Icon name="folderOpen" size={14} />
              {picking ? 'Đang mở...' : 'Chọn...'}
            </button>
          </div>

          {recentDirs.length > 0 && (
            <div className="phone-album-suggestions" style={{ marginTop: 4 }}>
              {recentDirs.map((dir) => (
                <button
                  key={dir}
                  type="button"
                  className={`phone-album-pill ${destDir.toLowerCase() === dir.toLowerCase() ? 'is-active' : ''}`}
                  onClick={() => setDestDir(dir)}
                  title={dir}
                  disabled={busy}
                >
                  📁 {dir}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Mode Selection: Move & Relink vs Backup Copy */}
        <div className="delete-mode-group">
          <label
            className={`delete-mode-option ${mode === 'move' ? 'is-selected' : ''}`}
            onClick={() => !busy && setMode('move')}
          >
            <input
              type="radio"
              name="transfer-mode"
              checked={mode === 'move'}
              onChange={() => setMode('move')}
              disabled={busy}
            />
            <div>
              <strong>Di chuyển &amp; liên kết trực tiếp (Khuyên dùng)</strong>
              <p>
                Chuyển hẳn tệp sang ổ đĩa mới để giải phóng ổ cũ/ổ C — giữ nguyên 100% tag, bộ sưu tập &amp; mốc thời gian.
              </p>
            </div>
          </label>

          <label
            className={`delete-mode-option ${mode === 'copy' ? 'is-selected' : ''}`}
            onClick={() => !busy && setMode('copy')}
          >
            <input
              type="radio"
              name="transfer-mode"
              checked={mode === 'copy'}
              onChange={() => setMode('copy')}
              disabled={busy}
            />
            <div>
              <strong>Sao lưu bản dự phòng (Copy)</strong>
              <p>
                Giữ nguyên tệp ở vị trí cũ và chép thêm 1 bản sao dự phòng (kèm phụ đề) sang ổ đĩa / USB đích.
              </p>
            </div>
          </label>
        </div>

        {/* Subfolder Organization */}
        <div className="field-label">
          <span>Cấu trúc thư mục con trong ổ đích</span>
          <div className="col-cover-tabs">
            <button
              type="button"
              className={`cat-picker-seg ${organizeBy === 'flat' ? 'is-active' : ''}`}
              onClick={() => setOrganizeBy('flat')}
              disabled={busy}
            >
              Để phẳng
            </button>
            <button
              type="button"
              className={`cat-picker-seg ${organizeBy === 'year_month' ? 'is-active' : ''}`}
              onClick={() => setOrganizeBy('year_month')}
              disabled={busy}
            >
              Năm / Tháng
            </button>
            <button
              type="button"
              className={`cat-picker-seg ${organizeBy === 'category' ? 'is-active' : ''}`}
              onClick={() => setOrganizeBy('category')}
              disabled={busy}
            >
              Theo Loại hình
            </button>
          </div>
          {previewPath && (
            <div className="drive-preview-path" title={previewPath}>
              <span>Đích dự kiến:</span> <code>{previewPath}</code>
            </div>
          )}
        </div>

        {error && <div className="alert-error">{error}</div>}

        <footer className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !destDir.trim()}
            onClick={handleConfirm}
          >
            <Icon name="hardDrive" size={14} />
            {busy
              ? mode === 'move'
                ? 'Đang di chuyển sang ổ đĩa...'
                : 'Đang sao lưu...'
              : mode === 'move'
                ? `Di chuyển ${count > 1 ? `${count} video` : 'video'}`
                : `Sao lưu ${count > 1 ? `${count} video` : 'video'}`}
          </button>
        </footer>
      </div>
    </div>
  )
}
