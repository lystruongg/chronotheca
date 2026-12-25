import { useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

const COLORS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export function CollectionModal({ onClose, onCreated }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(COLORS[0])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    setError('')
    try {
      const { collection } = await api.createCollection({
        name: name.trim(),
        description: description.trim(),
        color,
      })
      onCreated?.(collection)
      onClose()
    } catch (err) {
      setError(err.message || 'Không thể tạo bộ sưu tập')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel modal-panel-sm" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Tạo bộ sưu tập mới</h2>
            <p>Mỗi bộ sưu tập có thể tự tạo hệ thống tag riêng cho từng video</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <form className="stack-form" onSubmit={handleSubmit}>
          <label className="field-label">
            <span>Tên bộ sưu tập</span>
            <input
              type="text"
              className="text-input"
              placeholder="Ví dụ: Du lịch Đà Lạt 2026, Nguồn B-Roll..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>

          <label className="field-label">
            <span>Mô tả (tùy chọn)</span>
            <textarea
              className="text-input textarea"
              rows={3}
              placeholder="Ghi chú ngắn về bộ sưu tập này..."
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
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !name.trim()}>
              {saving ? 'Đang tạo...' : 'Tạo bộ sưu tập'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
