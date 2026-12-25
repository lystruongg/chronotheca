import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { formatDateInputValue } from '../utils/format'
import { Icon } from './Icons'

export function QuickEditModal({
  video,
  categories = [],
  onClose,
  onSaved,
  onCategoriesUpdated,
}) {
  const titleInputRef = useRef(null)
  const [title, setTitle] = useState(video.title || '')
  const [author, setAuthor] = useState(video.author || '')
  const [categoryId, setCategoryId] = useState(video.categoryId || 'other')
  const [seriesName, setSeriesName] = useState(video.seriesName || '')
  const [description, setDescription] = useState(video.description || '')
  const [recordedAt, setRecordedAt] = useState(formatDateInputValue(video.recordedAt))
  const [writeToFile, setWriteToFile] = useState(true)
  const [syncFilename, setSyncFilename] = useState(true)
  const [newCatName, setNewCatName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    titleInputRef.current?.focus()
    titleInputRef.current?.select()
  }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!title.trim()) return
    setSaving(true)
    setError('')
    try {
      const res = await api.updateVideo(video.id, {
        title: title.trim(),
        author: author.trim(),
        categoryId,
        seriesName: seriesName.trim(),
        description,
        recordedAt: recordedAt ? new Date(recordedAt).toISOString() : undefined,
        writeToFile,
        syncFilename,
      })

      let msg = 'Đã lưu chi tiết video'
      if (res.fileSync?.synced) {
        const engineLabel =
          res.fileSync.engine === 'ffmpeg'
            ? 'FFmpeg'
            : res.fileSync.engine === 'mp4-native'
              ? 'tệp MP4'
              : 'tệp .nfo đi kèm'
        msg = res.fileSync.renamed
          ? `Đã đổi tên tệp & ghi chi tiết vào ${engineLabel}`
          : `Đã ghi chi tiết vào ${engineLabel}`
      } else if (res.fileSync?.warning) {
        msg = res.fileSync.warning
      }
      onSaved?.(res.video, msg)
      onClose()
    } catch (err) {
      setError(err.message || 'Lưu chi tiết thất bại')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateCategory = async () => {
    const clean = newCatName.trim()
    if (!clean) return
    const created = await api.createCategory({
      name: clean,
      shortLabel: clean,
      color: '#e48ea6',
    })
    onCategoriesUpdated?.(created.categories || [])
    setCategoryId(created.category.id)
    setNewCatName('')
  }

  const handleReveal = async () => {
    try {
      await api.revealVideoFile(video.id)
    } catch (err) {
      setError(err.message || 'Không mở được thư mục tệp')
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !saving && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Sửa nhanh chi tiết video</h2>
            <p>Đổi tên, loại hình, series và đồng bộ trực tiếp xuống tệp trên ổ đĩa</p>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleReveal}
              title="Mở thư mục chứa tệp trong File Explorer"
            >
              <Icon name="folderOpen" size={15} /> Mở thư mục
            </button>
            <button type="button" className="icon-btn" onClick={onClose} disabled={saving}>
              <Icon name="close" size={18} />
            </button>
          </div>
        </header>

        <form className="stack-form" onSubmit={handleSubmit}>
          <div className="meta-edit-grid">
            <label className="field-label">
              <span>Tiêu đề video (Title)</span>
              <input
                ref={titleInputRef}
                type="text"
                className="text-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Nhập tên mới cho video..."
              />
            </label>
            <label className="field-label">
              <span>Tác giả / Nhóm nhạc / Nguồn</span>
              <input
                type="text"
                className="text-input"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Ví dụ: Girls' Generation, FreenBecky..."
              />
            </label>
          </div>

          <div className="meta-edit-grid">
            <label className="field-label">
              <span>Loại hình video</span>
              <select
                className="text-input"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <input
                  type="text"
                  className="text-input"
                  style={{ padding: '5px 9px', fontSize: 12 }}
                  placeholder="+ Tạo loại hình mới..."
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  disabled={!newCatName.trim()}
                  onClick={handleCreateCategory}
                >
                  Tạo
                </button>
              </div>
            </label>

            <label className="field-label">
              <span>Series / Chương trình (gom tập)</span>
              <input
                type="text"
                className="text-input"
                value={seriesName}
                onChange={(e) => setSeriesName(e.target.value)}
                placeholder="Ví dụ: Running Man, Soshi TamTam..."
              />
              <label className="field-label" style={{ marginTop: 6 }}>
                <span>Ngày ghi / mốc Timeline</span>
                <input
                  type="date"
                  className="text-input"
                  value={recordedAt}
                  onChange={(e) => setRecordedAt(e.target.value)}
                />
              </label>
            </label>
          </div>

          <label className="field-label">
            <span>Mô tả / Ghi chú</span>
            <textarea
              className="text-input textarea"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú thêm (tùy chọn)..."
            />
          </label>

          <div className="file-sync-box">
            <div className="file-sync-box-title">
              <Icon name="hardDrive" size={14} /> Lưu xuống tệp trên ổ đĩa
            </div>
            <p className="muted-note" style={{ fontSize: 11.5 }}>
              {video.sourceType === 'linked' ? (
                <>
                  <strong>Tệp gốc liên kết:</strong> <code>{video.storagePath}</code>
                </>
              ) : (
                <>
                  <strong>Bản sao trong kho:</strong> <code>{video.storagePath}</code> — muốn ghi thẳng tệp gốc ở thư mục máy tính hãy dùng <strong>Quét thư mục máy</strong>.
                </>
              )}
            </p>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={writeToFile}
                onChange={(e) => setWriteToFile(e.target.checked)}
              />
              <span>Ghi metadata (Title, Author, Mô tả, Loại hình) trực tiếp vào tệp video</span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={syncFilename}
                onChange={(e) => setSyncFilename(e.target.checked)}
              />
              <span>Đồng bộ đổi tên tệp vật lý theo tiêu đề mới</span>
            </label>
          </div>

          {error && <div className="alert-error">{error}</div>}

          <footer className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !title.trim()}>
              {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
