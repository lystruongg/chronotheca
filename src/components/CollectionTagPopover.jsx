import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

const TAG_PASTELS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export function CollectionTagPopover({
  collectionId,
  video,
  collectionTags = [],
  onClose,
  onUpdated,
  align = 'left',
}) {
  const ref = useRef(null)
  const [newName, setNewName] = useState('')
  const [color, setColor] = useState(TAG_PASTELS[0])
  const [saving, setSaving] = useState(false)

  const assignedIds = new Set((video.collectionTags || []).map((t) => t.id))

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

  const toggleTag = async (tagId) => {
    setSaving(true)
    try {
      const next = new Set(assignedIds)
      if (next.has(tagId)) {
        next.delete(tagId)
      } else {
        next.add(tagId)
      }
      const res = await api.setVideoCollectionTags(collectionId, video.id, {
        tagIds: Array.from(next),
      })
      onUpdated?.(res)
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
      const res = await api.setVideoCollectionTags(collectionId, video.id, {
        tagIds: Array.from(assignedIds),
        createTag: { name: clean, color },
      })
      setNewName('')
      onUpdated?.(res)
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
        <span>Tag riêng trong bộ sưu tập</span>
        <button type="button" className="icon-btn-xs" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>

      <div className="quick-popover-list">
        {collectionTags.length === 0 ? (
          <p className="muted-note" style={{ padding: '4px 2px' }}>
            Chưa có tag nào trong bộ sưu tập này. Hãy tự tạo tag riêng bên dưới (chọn được nhiều tag).
          </p>
        ) : (
          collectionTags.map((tag) => {
            const checked = assignedIds.has(tag.id)
            return (
              <button
                key={tag.id}
                type="button"
                className={`quick-popover-item ${checked ? 'is-checked' : ''}`}
                disabled={saving}
                onClick={() => toggleTag(tag.id)}
              >
                <span className="col-dot" style={{ background: tag.color }} />
                <span className="truncate">{tag.name}</span>
                {checked && (
                  <span className="quick-popover-check">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
            )
          })
        )}
      </div>

      <form className="quick-popover-create" onSubmit={handleCreateAndAssign}>
        <div className="swatch-row-sm">
          {TAG_PASTELS.map((c) => (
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
            placeholder="+ Tạo & gắn tag mới..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            disabled={saving}
          />
          <button
            type="submit"
            className="btn btn-primary btn-xs"
            disabled={!newName.trim() || saving}
          >
            Gắn
          </button>
        </div>
      </form>
    </div>
  )
}
