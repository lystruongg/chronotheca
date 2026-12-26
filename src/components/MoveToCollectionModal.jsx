import { useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

export function MoveToCollectionModal({
  videos = [],
  collections = [],
  activeCollection = null,
  onClose,
  onMoved,
}) {
  const availableTargets = collections.filter((c) => !activeCollection || c.id !== activeCollection.id)
  const [targetId, setTargetId] = useState(() => {
    const withFolder = availableTargets.find((c) => c.linkedFolderPath && c.folderExists)
    return withFolder?.id || availableTargets[0]?.id || ''
  })
  const [moveFiles, setMoveFiles] = useState(true)
  const [removeFromSource, setRemoveFromSource] = useState(true)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState('')

  const selectedCol = availableTargets.find((c) => c.id === targetId) || null
  const linkedVideosCount = videos.filter((v) => v.sourceType === 'linked').length
  const canMoveFiles = Boolean(
    selectedCol?.linkedFolderPath && selectedCol?.folderExists && linkedVideosCount > 0,
  )

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!selectedCol || videos.length === 0) return
    setMoving(true)
    setError('')
    try {
      const res = await api.moveVideosToCollection(selectedCol.id, {
        videoIds: videos.map((v) => v.id),
        fromCollectionId: activeCollection?.id || '',
        removeFromSource: Boolean(activeCollection && removeFromSource),
        moveFiles: Boolean(canMoveFiles && moveFiles),
      })

      let msg = `Đã chuyển ${res.movedCount} video sang "${selectedCol.name}"`
      if (res.filesMoved > 0) {
        msg += ` (di chuyển ${res.filesMoved} tệp gốc`
        if (res.sidecarsMoved > 0) msg += ` + ${res.sidecarsMoved} phụ đề/.nfo`
        msg += ')'
      }
      if (res.errors?.length > 0) {
        msg += ` — ${res.errors.length} tệp lỗi`
      }
      onMoved?.(msg)
      onClose()
    } catch (err) {
      setError(err.message || 'Không thể chuyển video sang bộ sưu tập')
    } finally {
      setMoving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !moving && onClose()}>
      <div className="modal-panel modal-panel-sm" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Chuyển {videos.length} video sang bộ sưu tập</h2>
            <p>
              {videos.length === 1
                ? videos[0].title
                : `Chuyển nhanh danh sách đã chọn & đồng bộ thư mục gốc trên ổ đĩa`}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={moving}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <form className="stack-form" onSubmit={handleSubmit}>
          {availableTargets.length === 0 ? (
            <p className="muted-note">
              Chưa có bộ sưu tập đích nào khác. Hãy tạo thêm một bộ sưu tập trước.
            </p>
          ) : (
            <>
              <div className="field-label">
                <span>Chọn bộ sưu tập đích</span>
                <div className="move-target-list">
                  {availableTargets.map((col) => {
                    const active = col.id === targetId
                    return (
                      <button
                        key={col.id}
                        type="button"
                        className={`move-target-item ${active ? 'is-selected' : ''}`}
                        onClick={() => setTargetId(col.id)}
                      >
                        <span className="col-dot" style={{ background: col.color }} />
                        <div className="move-target-meta">
                          <strong className="truncate">{col.name}</strong>
                          <span className="truncate">
                            {col.linkedFolderPath
                              ? col.linkedFolderPath
                              : 'Bộ sưu tập ảo (chưa gắn thư mục)'}
                          </span>
                        </div>
                        {col.linkedFolderPath && col.folderExists && (
                          <span className="move-folder-pill" title="Có gắn thư mục gốc trên ổ đĩa">
                            <Icon name="folder" size={12} />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {selectedCol && (
                <div className="file-sync-box">
                  <div className="file-sync-box-title">
                    <Icon name="hardDrive" size={14} /> Đồng bộ tệp gốc trên ổ đĩa
                  </div>

                  {canMoveFiles ? (
                    <>
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={moveFiles}
                          onChange={(e) => setMoveFiles(e.target.checked)}
                        />
                        <span>
                          Di chuyển luôn <strong>{linkedVideosCount} tệp gốc</strong> (kèm phụ đề{' '}
                          <code>.srt/.vtt/.nfo</code>) sang thư mục của bộ đích
                        </span>
                      </label>
                      {moveFiles && (
                        <div className="folder-rename-preview">
                          <code className="is-new">{selectedCol.linkedFolderPath}</code>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="muted-note" style={{ fontSize: 12 }}>
                      {selectedCol.linkedFolderPath
                        ? 'Thư mục gắn với bộ đích hiện không tồn tại trên ổ đĩa — chỉ chuyển tham chiếu trong kho.'
                        : 'Bộ sưu tập đích là bộ ảo (chưa gắn thư mục gốc) — chỉ chuyển tham chiếu trong kho. Bạn có thể gắn thư mục gốc trong phần Sửa bộ sưu tập.'}
                    </p>
                  )}

                  {activeCollection && (
                    <label className="checkbox-row" style={{ marginTop: 2 }}>
                      <input
                        type="checkbox"
                        checked={removeFromSource}
                        onChange={(e) => setRemoveFromSource(e.target.checked)}
                      />
                      <span>
                        Gỡ khỏi bộ sưu tập hiện tại (<strong>{activeCollection.name}</strong>)
                      </span>
                    </label>
                  )}
                </div>
              )}
            </>
          )}

          {error && <div className="alert-error">{error}</div>}

          <footer className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={moving}>
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={moving || !selectedCol || videos.length === 0}
            >
              {moving ? 'Đang chuyển...' : `Chuyển ${videos.length} video`}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
