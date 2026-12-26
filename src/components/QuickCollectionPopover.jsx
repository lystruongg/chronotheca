import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

const PASTEL_COLORS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export function QuickCollectionPopover({
  video,
  collections,
  onClose,
  onChanged,
  onRequestMove,
  align = 'right',
}) {
  const ref = useRef(null)
  const [filter, setFilter] = useState('')
  const [newName, setNewName] = useState('')
  const [busyId, setBusyId] = useState('')

  const memberIds = new Set((video.collections || []).map((c) => c.id))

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

  const filtered = collections.filter((c) =>
    c.name.toLowerCase().includes(filter.trim().toLowerCase()),
  )

  const toggleCollection = async (col) => {
    setBusyId(col.id)
    try {
      if (memberIds.has(col.id)) {
        await api.removeVideoFromCollection(col.id, video.id)
      } else {
        await api.addVideoToCollection(col.id, video.id)
      }
      onChanged?.()
    } finally {
      setBusyId('')
    }
  }

  const handleQuickCreate = async (e) => {
    e.preventDefault()
    const clean = newName.trim()
    if (!clean) return
    setBusyId('__create__')
    try {
      const color = PASTEL_COLORS[collections.length % PASTEL_COLORS.length]
      const { collection, existed } = await api.createCollection({
        name: clean,
        color,
        reuseIfExists: true,
      })
      await api.addVideoToCollection(collection.id, video.id)
      setNewName('')
      onChanged?.(
        existed
          ? `Đã thêm video vào bộ sưu tập "${collection.name}"`
          : `Đã tạo "${collection.name}" và thêm video vào`,
      )
    } finally {
      setBusyId('')
    }
  }

  return (
    <div
      ref={ref}
      className={`quick-popover ${align === 'left' ? 'align-left' : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="quick-popover-head">
        <span>Thêm vào bộ sưu tập</span>
        <button type="button" className="icon-btn-xs" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>

      {collections.length > 5 && (
        <input
          type="text"
          className="text-input"
          style={{ padding: '6px 9px', fontSize: 12 }}
          placeholder="Tìm nhanh bộ sưu tập..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}

      <div className="quick-popover-list">
        {filtered.length === 0 ? (
          <p className="muted-note" style={{ padding: '4px 2px' }}>
            {collections.length === 0
              ? 'Chưa có bộ sưu tập nào. Tạo nhanh bên dưới:'
              : 'Không tìm thấy bộ sưu tập phù hợp.'}
          </p>
        ) : (
          filtered.map((col) => {
            const checked = memberIds.has(col.id)
            return (
              <button
                key={col.id}
                type="button"
                className={`quick-popover-item ${checked ? 'is-checked' : ''}`}
                disabled={busyId === col.id}
                onClick={() => toggleCollection(col)}
              >
                <span className="col-dot" style={{ background: col.color }} />
                <span className="truncate">{col.name}</span>
                {col.linkedFolderPath && (
                  <span
                    className="quick-popover-folder-mark"
                    title={`Gắn thư mục: ${col.linkedFolderPath}`}
                  >
                    <Icon name="folder" size={11} />
                  </span>
                )}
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

      {collections.length > 0 && onRequestMove && (
        <button
          type="button"
          className="quick-popover-move-btn"
          onClick={() => {
            onClose()
            onRequestMove(video)
          }}
        >
          <Icon name="folderOpen" size={13} />
          <span>Chuyển hẳn sang bộ khác (kèm tệp)...</span>
        </button>
      )}

      <form className="quick-popover-create" onSubmit={handleQuickCreate}>
        <div className="quick-popover-create-row">
          <input
            type="text"
            placeholder="+ Tạo nhanh bộ sưu tập mới..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            disabled={busyId === '__create__'}
          />
          <button
            type="submit"
            className="btn btn-primary btn-xs"
            disabled={!newName.trim() || busyId === '__create__'}
          >
            Tạo
          </button>
        </div>
      </form>
    </div>
  )
}
