import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { formatDateInputValue } from '../utils/format'
import { DeleteVideoModal } from './DeleteVideoModal'
import { Icon } from './Icons'
import { OnlineLookupPanel } from './OnlineLookupPanel'

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh'))
    reader.readAsDataURL(file)
  })
}

export function QuickEditModal({
  video,
  categories = [],
  isRemoteClient = false,
  onClose,
  onSaved,
  onDeleted,
  onRequestPhoneAlbum,
  onRequestTransferDrive,
  onCategoriesUpdated,
}) {
  const titleInputRef = useRef(null)
  const fileInputRef = useRef(null)
  const [title, setTitle] = useState(video.title || '')
  const [author, setAuthor] = useState(video.author || '')
  const [categoryId, setCategoryId] = useState(video.categoryId || 'other')
  const [seriesName, setSeriesName] = useState(video.seriesName || '')
  const [description, setDescription] = useState(video.description || '')
  const [recordedAt, setRecordedAt] = useState(formatDateInputValue(video.recordedAt))
  const [coverPreview, setCoverPreview] = useState(video.thumbnailUrl || '')
  const [writeToFile, setWriteToFile] = useState(true)
  const [syncFilename, setSyncFilename] = useState(true)
  const [newCatName, setNewCatName] = useState('')
  const [saving, setSaving] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const [showUrlInput, setShowUrlInput] = useState(false)
  const [coverUrlDraft, setCoverUrlDraft] = useState('')
  const [showOnlineLookup, setShowOnlineLookup] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [error, setError] = useState('')
  const [infoNote, setInfoNote] = useState('')

  useEffect(() => {
    titleInputRef.current?.focus()
    titleInputRef.current?.select()
  }, [])

  const applyCoverPayload = async (payload, successMsg) => {
    setCoverBusy(true)
    setError('')
    try {
      const res = await api.setVideoCover(video.id, payload)
      if (res.video?.thumbnailUrl) {
        setCoverPreview(res.video.thumbnailUrl)
      }
      onSaved?.(res.video, successMsg)
      setInfoNote(successMsg)
    } catch (err) {
      setError(err.message || 'Không thể cập nhật ảnh bìa')
    } finally {
      setCoverBusy(false)
    }
  }

  const handleUploadLocalCover = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const dataUrl = await readFileAsDataUrl(file)
      await applyCoverPayload({ imageDataUrl: dataUrl }, 'Đã cập nhật ảnh bìa từ máy tính')
    } catch (err) {
      setError(err.message || 'Không đọc được tệp ảnh')
    }
  }

  const handleApplyCoverUrl = async () => {
    const clean = coverUrlDraft.trim()
    if (!clean) return
    await applyCoverPayload({ imageUrl: clean }, 'Đã tải ảnh bìa từ liên kết & lưu cục bộ')
    setCoverUrlDraft('')
    setShowUrlInput(false)
  }

  const handleApplyOnlineResult = async (item, { coverOnly = false } = {}) => {
    setError('')
    if (!coverOnly) {
      if (item.author && !author.trim()) setAuthor(item.author)
      else if (item.author) setAuthor(item.author)
      if (item.description) setDescription(item.description)
      if (item.recordedAt) {
        const formatted = formatDateInputValue(item.recordedAt)
        if (formatted) setRecordedAt(formatted)
      }
      if (item.seriesName && !seriesName.trim()) setSeriesName(item.seriesName)
      if (
        item.suggestedCategory &&
        categoryId === 'other' &&
        categories.some((c) => c.id === item.suggestedCategory)
      ) {
        setCategoryId(item.suggestedCategory)
      }
      setInfoNote(`Đã điền thông tin từ ${item.source} — nhớ bấm "Lưu thay đổi" để lưu xuống tệp`)
    }

    if (item.imageUrl) {
      await applyCoverPayload(
        { imageUrl: item.imageUrl },
        coverOnly
          ? `Đã tải ảnh bìa từ ${item.source}`
          : `Đã lấy thông tin & ảnh bìa từ ${item.source}`,
      )
    }
    setShowOnlineLookup(false)
  }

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

  const handleRelink = async () => {
    setError('')
    try {
      const res = await api.relinkVideoFile(video.id)
      if (!res.cancelled && res.video) {
        onSaved?.(
          res.video,
          res.freedCopy
            ? `Đã liên kết tệp gốc "${res.video.storagePath}" & xóa bản sao thừa trong data/`
            : `Đã cập nhật liên kết tệp gốc`,
        )
        onClose()
      }
    } catch (err) {
      setError(err.message || 'Không thể liên kết lại tệp gốc')
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !saving && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Sửa nhanh chi tiết video</h2>
            <p>Đổi tên, ảnh bìa, tra cứu mô tả online và đồng bộ trực tiếp xuống tệp trên ổ đĩa</p>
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

        <form
          className="stack-form"
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !saving && title.trim()) {
              handleSubmit(e)
            }
          }}
        >
          {/* Cover Preview + Upload / Paste URL / Online Lookup */}
          <div className="cover-editor-strip">
            <div className="cover-editor-preview">
              {coverPreview ? (
                <img src={coverPreview} alt={title} />
              ) : (
                <div className="thumb-placeholder">
                  <Icon name="image" size={22} />
                </div>
              )}
              {coverBusy && <div className="cover-busy-overlay">Đang tải...</div>}
            </div>
            <div className="cover-editor-controls">
              <div className="cover-editor-title">Ảnh bìa &amp; Tra cứu tự động</div>
              <div className="cover-editor-btns">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleUploadLocalCover}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  disabled={coverBusy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="upload" size={13} /> Ảnh từ máy
                </button>
                <button
                  type="button"
                  className={`btn btn-xs ${showUrlInput ? 'btn-rose' : 'btn-secondary'}`}
                  disabled={coverBusy}
                  onClick={() => {
                    setShowUrlInput((v) => !v)
                    setShowOnlineLookup(false)
                  }}
                >
                  <Icon name="image" size={13} /> Dán link ảnh
                </button>
                <button
                  type="button"
                  className={`btn btn-xs ${showOnlineLookup ? 'btn-primary' : 'btn-rose'}`}
                  disabled={coverBusy}
                  onClick={() => {
                    setShowOnlineLookup((v) => !v)
                    setShowUrlInput(false)
                  }}
                >
                  <Icon name="sparkles" size={13} /> Tìm thông tin online
                </button>
              </div>
              {showUrlInput && (
                <div className="cover-url-row">
                  <input
                    type="url"
                    className="text-input"
                    placeholder="Dán link ảnh https://..."
                    value={coverUrlDraft}
                    onChange={(e) => setCoverUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        handleApplyCoverUrl()
                      }
                    }}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={coverBusy || !coverUrlDraft.trim()}
                    onClick={handleApplyCoverUrl}
                  >
                    Tải về
                  </button>
                </div>
              )}
            </div>
          </div>

          {showOnlineLookup && (
            <OnlineLookupPanel
              initialQuery={title}
              lookupType="video"
              onApply={handleApplyOnlineResult}
              onClose={() => setShowOnlineLookup(false)}
            />
          )}

          {infoNote && (
            <div className="alert-success" style={{ padding: '7px 11px', fontSize: 12 }}>
              {infoNote}
            </div>
          )}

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
                placeholder="Ví dụ: Girls' Generation, Studio Ghibli..."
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
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú thêm hoặc bấm 'Tìm thông tin online' ở trên để tự điền..."
            />
          </label>

          <div className="file-sync-box">
            <div className="file-sync-box-title">
              <Icon name="hardDrive" size={14} /> Lưu xuống tệp trên ổ đĩa
            </div>
            <p className="muted-note" style={{ fontSize: 11.5 }}>
              {video.sourceType === 'linked' ? (
                <>
                  <strong>Tệp gốc liên kết trực tiếp:</strong> <code>{video.storagePath}</code>
                </>
              ) : (
                <>
                  <strong>Bản sao cũ trong data/:</strong> <code>{video.storagePath}</code>.{' '}
                  <button
                    type="button"
                    className="inline-col-link"
                    onClick={handleRelink}
                    style={{ fontSize: 11.5 }}
                  >
                    Trỏ sang tệp gốc trên máy &amp; xóa bản sao →
                  </button>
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

          <footer className="modal-footer" style={{ justifyContent: 'space-between' }}>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setShowDeleteModal(true)}
                disabled={saving}
              >
                <Icon name="trash" size={14} /> Xóa...
              </button>
              {onRequestPhoneAlbum && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    onClose()
                    onRequestPhoneAlbum(video)
                  }}
                  disabled={saving}
                  title="Đưa video này vào 1 hoặc nhiều Album trên iPhone Photos"
                >
                  <Icon name="smartphone" size={14} /> Album iPhone
                </button>
              )}
              {!isRemoteClient && onRequestTransferDrive && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    onClose()
                    onRequestTransferDrive(video)
                  }}
                  disabled={saving}
                  title="Di chuyển hoặc sao lưu video này sang bất kỳ ổ đĩa / USB nào"
                >
                  <Icon name="hardDrive" size={14} /> Chuyển ổ đĩa
                </button>
              )}
            </div>
            <div className="btn-row">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                Hủy
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || !title.trim()}>
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </footer>
        </form>
      </div>

      {showDeleteModal && (
        <DeleteVideoModal
          video={video}
          onClose={() => setShowDeleteModal(false)}
          onDeleted={(ids, msg) => {
            setShowDeleteModal(false)
            onDeleted?.(ids[0] || video.id, msg)
            onClose()
          }}
        />
      )}
    </div>
  )
}
