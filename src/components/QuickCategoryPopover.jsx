import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

const CAT_COLORS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export function QuickCategoryPopover({
  video,
  categories = [],
  onClose,
  onChanged,
  onCategoriesUpdated,
  align = 'left',
}) {
  const ref = useRef(null)
  const [newName, setNewName] = useState('')
  const [color, setColor] = useState(CAT_COLORS[0])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        onClose()
      }
    }
    const onEsc = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onOutside)
    window.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      window.removeEventListener('keydown', onEsc)
    }
  }, [onClose])

  const selectCategory = async (cat) => {
    if (cat.id === video.categoryId) {
      onClose()
      return
    }
    setSaving(true)
    try {
      const { video: updated } = await api.updateVideo(video.id, { categoryId: cat.id })
      onChanged?.(updated, `Đã chuyển sang "${cat.name}"`)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const handleCreateAndAssign = async (e) => {
    e.preventDefault()
    const clean = newName.trim()
    if (!clean) return
    setSaving(true)
    try {
      const created = await api.createCategory({
        name: clean,
        shortLabel: clean,
        color,
      })
      onCategoriesUpdated?.(created.categories || [])
      const { video: updated } = await api.updateVideo(video.id, {
        categoryId: created.category.id,
      })
      setNewName('')
      onChanged?.(updated, `Đã tạo loại hình "${created.category.name}" và gắn cho video`)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      ref={ref}
      className={`quick-popover ${align === 'left' ? 'align-left' : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="quick-popover-head">
        <span>Chọn loại hình video</span>
        <button type="button" className="icon-btn-xs" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="quick-popover-list">
        {categories.map((cat) => {
          const active = cat.id === video.categoryId
          return (
            <button
              key={cat.id}
              type="button"
              className={`quick-popover-item ${active ? 'is-checked' : ''}`}
              disabled={saving}
              onClick={() => selectCategory(cat)}
            >
              <span className="col-dot" style={{ background: cat.color }} />
              <span className="truncate">{cat.name}</span>
              {active && (
                <span className="quick-popover-check">
                  <Icon name="check" size={14} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      <form className="quick-popover-create" onSubmit={handleCreateAndAssign}>
        <div className="swatch-row-sm">
          {CAT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`swatch-dot-sm ${color === c ? 'is-selected' : ''}`}
              style={{ background: c }}
              onClick={() => setColor(c)}
              aria-label={c}
            />
          ))}
        </div>
        <div className="quick-popover-create-row">
          <input
            type="text"
            placeholder="+ Thêm loại hình mới..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            disabled={saving}
          />
          <button
            type="submit"
            className="btn btn-primary btn-xs"
            disabled={!newName.trim() || saving}
          >
            Tạo
          </button>
        </div>
      </form>
    </div>
  )
}
