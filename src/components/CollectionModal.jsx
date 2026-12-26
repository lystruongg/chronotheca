import { useRef, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'
import { OnlineLookupPanel } from './OnlineLookupPanel'

const COLORS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh'))
    reader.readAsDataURL(file)
  })
}

function previewRenamedFolder(oldPath, newName) {
  if (!oldPath || !newName) return ''
  const sep = oldPath.includes('\\') ? '\\' : '/'
  const cleanOld = oldPath.replace(/[\\/]+$/, '')
  const lastIdx = Math.max(cleanOld.lastIndexOf('\\'), cleanOld.lastIndexOf('/'))
  const parent = lastIdx >= 0 ? cleanOld.slice(0, lastIdx) : ''
  const safeLeaf = newName
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
  if (!safeLeaf) return ''
  return parent ? `${parent}${sep}${safeLeaf}` : safeLeaf
}

export function CollectionModal({ collection = null, onClose, onSaved }) {
  const isEdit = Boolean(collection?.id)
  const fileInputRef = useRef(null)
  const [name, setName] = useState(collection?.name || '')
  const [description, setDescription] = useState(collection?.description || '')
  const [color, setColor] = useState(collection?.color || COLORS[0])
  const [linkedFolderPath, setLinkedFolderPath] = useState(collection?.linkedFolderPath || '')
  const [renameFolder, setRenameFolder] = useState(true)
  const [coverPreview, setCoverPreview] = useState(collection?.coverUrl || '')
  const [pendingCover, setPendingCover] = useState(null) // { imageDataUrl?, imageUrl?, clear? }
  const [showUrlInput, setShowUrlInput] = useState(false)
  const [coverUrlDraft, setCoverUrlDraft] = useState('')
  const [showOnlineLookup, setShowOnlineLookup] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const nameChanged =
    isEdit && name.trim().length > 0 && name.trim() !== (collection?.name || '').trim()
  const sameLinkedAsInitial =
    linkedFolderPath.trim() !== '' &&
    linkedFolderPath.trim() === (collection?.linkedFolderPath || '').trim()
  const canPromptFolderRename =
    isEdit && nameChanged && sameLinkedAsInitial && Boolean(collection?.canRenameFolder)
  const previewPath = canPromptFolderRename
    ? previewRenamedFolder(linkedFolderPath.trim(), name.trim())
    : ''

  const handleBrowseFolder = async () => {
    setError('')
    try {
      const res = await api.pickNativeFolder({ initialDir: linkedFolderPath })
      if (!res.cancelled && res.folderPath) {
        setLinkedFolderPath(res.folderPath)
      }
    } catch (err) {
      setError(err.message || 'Không mở được hộp thoại chọn thư mục')
    }
  }

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const dataUrl = await readFileAsDataUrl(file)
      setCoverPreview(dataUrl)
      setPendingCover({ imageDataUrl: dataUrl })
      setError('')
    } catch (err) {
      setError(err.message || 'Không thể đọc tệp ảnh')
    }
  }

  const handleStageUrl = () => {
    const clean = coverUrlDraft.trim()
    if (!clean) return
    setCoverPreview(clean)
    setPendingCover({ imageUrl: clean })
    setCoverUrlDraft('')
    setShowUrlInput(false)
  }

  const handleApplyOnline = async (item, { coverOnly = false } = {}) => {
    if (!coverOnly && item.description) {
      setDescription(item.description)
    }
    if (item.imageUrl) {
      setCoverPreview(item.imageUrl)
      setPendingCover({ imageUrl: item.imageUrl })
    }
    setShowOnlineLookup(false)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    setError('')
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        color,
        linkedFolderPath: linkedFolderPath.trim(),
        ...(canPromptFolderRename ? { renameFolder } : {}),
      }
      const res = isEdit
        ? await api.updateCollection(collection.id, payload)
        : await api.createCollection(payload)

      const savedCol = res.collection || res
      if (pendingCover && savedCol?.id) {
        await api.setCollectionCover(savedCol.id, pendingCover)
      }
      onSaved?.(savedCol, isEdit, res.folderSync || null)
      onClose()
    } catch (err) {
      setError(err.message || (isEdit ? 'Không thể cập nhật bộ sưu tập' : 'Không thể tạo bộ sưu tập'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !saving && onClose()}>
      <div className="modal-panel" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>{isEdit ? 'Chỉnh sửa bộ sưu tập' : 'Tạo bộ sưu tập mới'}</h2>
            <p>
              {isEdit
                ? 'Đổi tên, đồng bộ thư mục gốc, ảnh bìa hoặc mô tả — toàn bộ video & tag phụ được giữ nguyên'
                : 'Tự tạo bộ sưu tập kèm thư mục gốc liên kết, ảnh bìa & mô tả online'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={saving}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <form className="stack-form" onSubmit={handleSubmit}>
          <label className="field-label">
            <span>Tên bộ sưu tập</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="text-input"
                style={{ flex: 1 }}
                placeholder="Ví dụ: Girls' Generation, Studio Ghibli, Running Man..."
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
              <button
                type="button"
                className={`btn btn-sm ${showOnlineLookup ? 'btn-primary' : 'btn-rose'}`}
                onClick={() => {
                  setShowOnlineLookup((v) => !v)
                  setShowUrlInput(false)
                }}
                title="Tìm mô tả và ảnh bìa tự động trên Wikipedia / iTunes / TVMaze"
              >
                <Icon name="sparkles" size={14} /> Lấy online
              </button>
            </div>
          </label>

          {/* Pre-checked Folder Rename Confirmation Box */}
          {canPromptFolderRename && previewPath && (
            <div className="file-sync-box">
              <div className="file-sync-box-title">
                <Icon name="hardDrive" size={14} /> Đồng bộ tên thư mục gốc trên ổ đĩa
              </div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={renameFolder}
                  onChange={(e) => setRenameFolder(e.target.checked)}
                />
                <span>
                  Đổi luôn tên thư mục gốc &amp; tự cập nhật đường dẫn toàn bộ video bên trong
                </span>
              </label>
              {renameFolder && (
                <div className="folder-rename-preview">
                  <code>{linkedFolderPath}</code>
                  <span className="folder-rename-arrow">→</span>
                  <code className="is-new">{previewPath}</code>
                </div>
              )}
            </div>
          )}

          {isEdit && nameChanged && sameLinkedAsInitial && collection?.folderProtected && (
            <div className="muted-note" style={{ fontSize: 12 }}>
              <Icon name="info" size={13} /> {collection.folderProtectedReason} — chỉ đổi tên bộ sưu tập trong Chronotheca.
            </div>
          )}

          {showOnlineLookup && (
            <OnlineLookupPanel
              initialQuery={name}
              lookupType="collection"
              onApply={handleApplyOnline}
              onClose={() => setShowOnlineLookup(false)}
            />
          )}

          {/* Linked Root Folder Picker */}
          <label className="field-label">
            <span>Thư mục gốc trên máy tính (tùy chọn — dùng khi đổi tên / chuyển tệp)</span>
            <div className="folder-form">
              <input
                type="text"
                className="text-input"
                placeholder="Ví dụ: G:\film\Ghibli (để trống nếu là bộ sưu tập ảo)"
                value={linkedFolderPath}
                onChange={(e) => setLinkedFolderPath(e.target.value)}
                disabled={saving}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleBrowseFolder}
                disabled={saving}
              >
                <Icon name="folderOpen" size={14} /> Chọn...
              </button>
              {linkedFolderPath && (
                <button
                  type="button"
                  className="icon-btn"
                  title="Gỡ liên kết thư mục gốc"
                  onClick={() => setLinkedFolderPath('')}
                  disabled={saving}
                >
                  <Icon name="close" size={15} />
                </button>
              )}
            </div>
          </label>

          {/* Cover Upload / URL / Clear */}
          <div className="cover-editor-strip">
            <div className="cover-editor-preview">
              {coverPreview ? (
                <img src={coverPreview} alt={name || 'Ảnh bìa'} />
              ) : (
                <div className="thumb-placeholder">
                  <Icon name="collection" size={22} />
                </div>
              )}
            </div>
            <div className="cover-editor-controls">
              <div className="cover-editor-title">Ảnh bìa bộ sưu tập (tùy chọn)</div>
              <div className="cover-editor-btns">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="upload" size={13} /> Ảnh từ máy
                </button>
                <button
                  type="button"
                  className={`btn btn-xs ${showUrlInput ? 'btn-rose' : 'btn-secondary'}`}
                  onClick={() => {
                    setShowUrlInput((v) => !v)
                    setShowOnlineLookup(false)
                  }}
                >
                  <Icon name="image" size={13} /> Dán link ảnh
                </button>
                {coverPreview && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setCoverPreview('')
                      setPendingCover({ clear: true })
                    }}
                  >
                    Dùng ghép 4 khung
                  </button>
                )}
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
                        handleStageUrl()
                      }
                    }}
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={!coverUrlDraft.trim()}
                    onClick={handleStageUrl}
                  >
                    Chọn
                  </button>
                </div>
              )}
            </div>
          </div>

          <label className="field-label">
            <span>Mô tả (tùy chọn)</span>
            <textarea
              className="text-input textarea"
              rows={2}
              placeholder="Ghi chú ngắn về bộ sưu tập này (hoặc bấm 'Lấy online' để tự điền)..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>

          <div className="field-label">
            <span>Màu pastel nhận diện</span>
            <div className="color-swatches">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`color-swatch ${color === c ? 'is-selected' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  aria-label={c}
                />
              ))}
            </div>
          </div>

          {error && <div className="alert-error">{error}</div>}

          <footer className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !name.trim()}>
              {saving ? 'Đang lưu...' : isEdit ? 'Lưu thay đổi' : 'Tạo bộ sưu tập'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
