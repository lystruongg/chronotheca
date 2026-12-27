import { useState } from 'react'
import { api } from '../api/client'
import { formatFileSize } from '../utils/format'
import { Icon } from './Icons'

export function DeleteVideoModal({
  video = null,
  videos = null,
  onBeforeDelete,
  onClose,
  onDeleted,
}) {
  const targetList = Array.isArray(videos) && videos.length > 0 ? videos : video ? [video] : []
  const count = targetList.length
  const linkedCount = targetList.filter((v) => v.sourceType === 'linked').length
  const phoneCount = targetList.filter((v) => Boolean(v.phoneAssetName)).length
  const hasLinked = linkedCount > 0
  const hasPhoneOrigin = phoneCount > 0
  const totalSize = targetList.reduce((sum, v) => sum + (Number(v.fileSize) || 0), 0)

  const [mode, setMode] = useState('unlink') // 'unlink' | 'delete_file'
  const [deleteOnPhone, setDeleteOnPhone] = useState(false)
  const [ackChecked, setAckChecked] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  const wantsDeleteOriginal = hasLinked && mode === 'delete_file'
  const wantsDeletePhone = hasPhoneOrigin && deleteOnPhone
  const canConfirm = !deleting && count > 0 && (!wantsDeleteOriginal || ackChecked)

  const handleConfirm = async () => {
    if (!canConfirm) return
    setDeleting(true)
    setError('')
    try {
      if (typeof onBeforeDelete === 'function') {
        await onBeforeDelete()
      }

      if (count === 1) {
        const single = targetList[0]
        const res = await api.deleteVideo(single.id, {
          deleteFile: wantsDeleteOriginal,
          deletePhone: wantsDeletePhone,
        })
        const phoneSuffix = res.queuedForPhoneDelete
          ? ' • đã xếp hàng đợi xóa trên iPhone Photos'
          : hasPhoneOrigin
            ? ' • vẫn giữ nguyên trong iPhone Photos'
            : ''
        const msg = res.deletedOriginalFile
          ? (res.deleteMethod === 'recycle-bin'
              ? 'Đã xóa video và chuyển tệp gốc vào Thùng rác Windows'
              : 'Đã xóa video và xóa tệp gốc trên máy') + phoneSuffix
          : (hasLinked
              ? 'Đã gỡ video khỏi Chronotheca (tệp gốc vẫn được giữ nguyên)'
              : 'Đã xóa video khỏi Chronotheca') + phoneSuffix
        onDeleted?.([single.id], msg)
      } else {
        const ids = targetList.map((v) => v.id)
        const res = await api.batchDeleteVideos(ids, {
          deleteFile: wantsDeleteOriginal,
          deletePhone: wantsDeletePhone,
        })
        const removedIds = ids.filter((id) => !(res.failedIds || []).includes(id))
        const phoneSuffix =
          res.queuedPhoneCount > 0
            ? ` • đã xếp ${res.queuedPhoneCount} clip vào hàng đợi xóa iPhone`
            : hasPhoneOrigin
              ? ' • vẫn giữ nguyên trên iPhone Photos'
              : ''
        const msg = wantsDeleteOriginal
          ? (res.deleteMethod === 'recycle-bin'
              ? `Đã xóa ${res.deletedCount} video và chuyển ${res.deletedFilesCount} tệp gốc vào Thùng rác`
              : `Đã xóa ${res.deletedCount} video và ${res.deletedFilesCount} tệp gốc trên máy`) +
            phoneSuffix
          : (hasLinked
              ? `Đã gỡ ${res.deletedCount} video khỏi Chronotheca (tệp gốc vẫn được giữ nguyên)`
              : `Đã xóa ${res.deletedCount} video khỏi Chronotheca`) + phoneSuffix
        onDeleted?.(removedIds, msg)
      }
    } catch (err) {
      setError(err.message || 'Không thể xóa video')
      setDeleting(false)
    }
  }

  const singleVideo = count === 1 ? targetList[0] : null

  return (
    <div className="modal-backdrop" style={{ zIndex: 65 }} onClick={() => !deleting && onClose()}>
      <div className="modal-panel modal-panel-sm" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>{count > 1 ? `Xóa ${count} video đã chọn` : hasLinked ? 'Gỡ hoặc xóa video' : 'Xóa video khỏi kho'}</h2>
            <p>
              {count > 1
                ? `Tổng dung lượng: ${formatFileSize(totalSize)}`
                : 'Chọn cách xử lý tệp trước khi xác nhận'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={deleting}>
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
              <span>
                {formatFileSize(singleVideo.fileSize)} • {singleVideo.filename}
              </span>
            </div>
          </div>
        ) : (
          <div className="delete-batch-preview">
            {targetList.slice(0, 5).map((v) => (
              <div key={v.id} className="delete-batch-item">
                <span className="truncate">{v.title}</span>
                <em>{formatFileSize(v.fileSize)}</em>
              </div>
            ))}
            {count > 5 && <div className="muted-note">...và {count - 5} video khác</div>}
          </div>
        )}

        {hasLinked ? (
          <div className="delete-mode-group">
            <label
              className={`delete-mode-option ${mode === 'unlink' ? 'is-selected' : ''}`}
              onClick={() => {
                setMode('unlink')
                setAckChecked(false)
              }}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={mode === 'unlink'}
                onChange={() => setMode('unlink')}
              />
              <div>
                <strong>Chỉ gỡ khỏi Chronotheca</strong>
                <p>Tệp gốc trên máy tính vẫn được giữ nguyên.</p>
              </div>
            </label>

            <label
              className={`delete-mode-option is-danger ${mode === 'delete_file' ? 'is-selected' : ''}`}
              onClick={() => setMode('delete_file')}
            >
              <input
                type="radio"
                name="delete-mode"
                checked={mode === 'delete_file'}
                onChange={() => setMode('delete_file')}
              />
              <div>
                <strong>
                  Xóa luôn {linkedCount > 1 ? `${linkedCount} tệp gốc` : 'tệp gốc'} trên máy tính
                </strong>
                <p>Chuyển tệp gốc vào Thùng rác Windows và gỡ khỏi Chronotheca.</p>
              </div>
            </label>
          </div>
        ) : (
          <p className="muted-note">
            Xác nhận sẽ gỡ {count > 1 ? `${count} bản sao này` : 'bản sao này'} khỏi thư viện Chronotheca cùng các mốc thời gian.
          </p>
        )}

        {hasPhoneOrigin && (
          <div className="delete-phone-option-box">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={deleteOnPhone}
                onChange={(e) => setDeleteOnPhone(e.target.checked)}
              />
              <span>
                <strong>
                  Đồng thời xếp hàng đợi xóa {phoneCount > 1 ? `${phoneCount} clip gốc` : 'clip gốc'} khỏi app Ảnh (Photos) trên iPhone
                </strong>
                <br />
                <em className="muted-note" style={{ fontStyle: 'normal', fontSize: 11.5 }}>
                  Bỏ chọn để chỉ xóa khỏi Chronotheca và giữ nguyên video trên iPhone.
                </em>
              </span>
            </label>
          </div>
        )}

        {wantsDeleteOriginal && (
          <div className="delete-strict-box">
            {singleVideo && (
              <div className="delete-strict-path">
                <span>Tệp sẽ bị xóa:</span>
                <code>{singleVideo.storagePath}</code>
              </div>
            )}
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={ackChecked}
                onChange={(e) => setAckChecked(e.target.checked)}
              />
              <span>
                Tôi xác nhận muốn xóa {linkedCount > 1 ? `${linkedCount} tệp gốc` : 'tệp gốc'} (
                <strong>{formatFileSize(totalSize)}</strong>) khỏi thư mục trên máy
              </span>
            </label>
          </div>
        )}

        {error && <div className="alert-error">{error}</div>}

        <footer className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={deleting}>
            Hủy
          </button>
          <button
            type="button"
            className={`btn ${wantsDeleteOriginal || wantsDeletePhone || !hasLinked ? 'btn-danger' : 'btn-primary'}`}
            disabled={!canConfirm}
            onClick={handleConfirm}
          >
            <Icon name="trash" size={14} />
            {deleting
              ? 'Đang xóa...'
              : wantsDeleteOriginal
                ? `Xóa luôn ${linkedCount > 1 ? `${linkedCount} tệp gốc` : 'tệp gốc'}`
                : hasLinked
                  ? `Gỡ ${count > 1 ? `${count} video` : 'khỏi thư viện'}`
                  : `Xóa ${count > 1 ? `${count} video` : 'video'}`}
          </button>
        </footer>
      </div>
    </div>
  )
}
