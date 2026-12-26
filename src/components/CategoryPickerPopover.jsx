import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icons'

const PASTELS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export function CategoryPickerPopover({
  categories,
  categoryCounts,
  scopeTotal,
  selectedCategoryId,
  canCreate = true,
  onSelect,
  onCreateCategory,
  onDeleteCategory,
  onClose,
}) {
  const ref = useRef(null)
  const [query, setQuery] = useState('')
  const [onlyPopulated, setOnlyPopulated] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState(() => PASTELS[categories.length % PASTELS.length])
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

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

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = categories.filter((cat) => {
      const count = categoryCounts[cat.id] || 0
      if (onlyPopulated && count === 0 && cat.id !== selectedCategoryId) return false
      if (!q) return true
      return (
        cat.name.toLowerCase().includes(q) ||
        (cat.shortLabel || '').toLowerCase().includes(q)
      )
    })

    return list.sort((a, b) => {
      if (a.id === selectedCategoryId) return -1
      if (b.id === selectedCategoryId) return 1
      const countDiff = (categoryCounts[b.id] || 0) - (categoryCounts[a.id] || 0)
      if (countDiff !== 0) return countDiff
      if (a.id === 'other') return 1
      if (b.id === 'other') return -1
      return a.name.localeCompare(b.name, 'vi')
    })
  }, [categories, categoryCounts, onlyPopulated, query, selectedCategoryId])

  const populatedCount = useMemo(
    () => categories.filter((c) => (categoryCounts[c.id] || 0) > 0).length,
    [categories, categoryCounts],
  )

  const handleCreate = async (e) => {
    e.preventDefault()
    const clean = newName.trim()
    if (!clean || creating) return
    setCreating(true)
    setError('')
    try {
      await onCreateCategory({ name: clean, color: newColor })
      setNewName('')
      setNewColor(PASTELS[(categories.length + 1) % PASTELS.length])
    } catch (err) {
      setError(err.message || 'Không thể tạo loại hình')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div ref={ref} className="quick-popover category-picker-popover" onClick={(e) => e.stopPropagation()}>
      <div className="quick-popover-head">
        <span>Tất cả loại hình ({categories.length})</span>
        <button type="button" className="icon-btn-xs" onClick={onClose} aria-label="Đóng">
          <Icon name="close" size={14} />
        </button>
      </div>

      <div className="cat-picker-search">
        <Icon name="search" size={14} />
        <input
          type="text"
          placeholder={`Tìm trong ${categories.length} loại hình...`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
        {query && (
          <button
            type="button"
            className="icon-btn-xs"
            onClick={() => setQuery('')}
            aria-label="Xóa từ khóa"
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </div>

      <div className="cat-picker-subbar">
        <button
          type="button"
          className={`cat-picker-seg ${!onlyPopulated ? 'is-active' : ''}`}
          onClick={() => setOnlyPopulated(false)}
        >
          Tất cả ({categories.length})
        </button>
        <button
          type="button"
          className={`cat-picker-seg ${onlyPopulated ? 'is-active' : ''}`}
          onClick={() => setOnlyPopulated(true)}
        >
          Có video ({populatedCount})
        </button>
      </div>

      <div className="cat-picker-list">
        {!query && (
          <button
            type="button"
            className={`quick-popover-item ${selectedCategoryId === 'all' ? 'is-checked' : ''}`}
            onClick={() => {
              onSelect('all')
              onClose()
            }}
          >
            <span className="col-dot" style={{ background: 'var(--rose)' }} />
            <span className="truncate">Tất cả video</span>
            <em className="cat-picker-count">{scopeTotal}</em>
          </button>
        )}

        {filteredCategories.length === 0 ? (
          <p className="muted-note" style={{ textAlign: 'center', padding: '14px 8px' }}>
            Không tìm thấy loại hình phù hợp
          </p>
        ) : (
          filteredCategories.map((cat) => {
            const count = categoryCounts[cat.id] || 0
            const isSelected = selectedCategoryId === cat.id
            return (
              <div key={cat.id} className="cat-picker-row">
                <button
                  type="button"
                  className={`quick-popover-item ${isSelected ? 'is-checked' : ''} ${
                    count === 0 && !isSelected ? 'is-muted-row' : ''
                  }`}
                  onClick={() => {
                    onSelect(cat.id === selectedCategoryId ? 'all' : cat.id)
                    onClose()
                  }}
                >
                  <span className="col-dot" style={{ background: cat.color }} />
                  <span className="truncate">{cat.name}</span>
                  <em className="cat-picker-count">{count}</em>
                  {isSelected && <Icon name="check" size={14} />}
                </button>
                {!cat.isBuiltin && onDeleteCategory && (
                  <button
                    type="button"
                    className="cat-picker-del"
                    title={`Xóa loại hình "${cat.name}"`}
                    onClick={() => onDeleteCategory(cat)}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                )}
              </div>
            )
          })
        )}
      </div>

      {canCreate && (
        <form className="cat-picker-create" onSubmit={handleCreate}>
          <div className="cat-picker-swatches">
            {PASTELS.map((c) => (
              <button
                key={c}
                type="button"
                className={`cat-swatch-dot ${newColor === c ? 'is-selected' : ''}`}
                style={{ background: c }}
                onClick={() => setNewColor(c)}
                aria-label={`Màu ${c}`}
              />
            ))}
          </div>
          <div className="quick-popover-create" style={{ borderTop: 'none', paddingTop: 0 }}>
            <input
              type="text"
              placeholder="+ Tạo loại hình mới..."
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary btn-xs"
              disabled={!newName.trim() || creating}
            >
              Thêm
            </button>
          </div>
          {error && <div className="alert-error" style={{ padding: '6px 8px', fontSize: 11.5 }}>{error}</div>}
        </form>
      )}
    </div>
  )
}
