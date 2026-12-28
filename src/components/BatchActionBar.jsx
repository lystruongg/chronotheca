import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

const PASTELS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export function BatchActionBar({
  selectedIds = [],
  totalVisibleCount = 0,
  collections = [],
  categories = [],
  activeCollection = null,
  onSelectAll,
  onClear,
  onDone,
  onCategoriesUpdated,
  onRequestMove,
  onRequestTransferDrive,
  onRequestRename,
  onRequestPhoneAlbum,
  onRequestDelete,
  isRemoteClient = false,
}) {
  const barRef = useRef(null)
  const [openMenu, setOpenMenu] = useState('') // '' | 'collection' | 'category' | 'series'
  const [newColName, setNewColName] = useState('')
  const [newCatName, setNewCatName] = useState('')
  const [seriesInput, setSeriesInput] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onOutside = (e) => {
      if (barRef.current && !barRef.current.contains(e.target)) {
        setOpenMenu('')
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

  const count = selectedIds.length
  if (count === 0) return null

  const allSelected = totalVisibleCount > 0 && count >= totalVisibleCount

  const handleAddToCollection = async (col) => {
    setBusy(true)
    try {
      await api.batchAddVideosToCollection(col.id, selectedIds)
      setOpenMenu('')
      onDone?.(`Đã thêm ${count} video vào "${col.name}"`, { clearSelection: true })
    } finally {
      setBusy(false)
    }
  }

  const handleQuickCreateCollection = async (e) => {
    e.preventDefault()
    const clean = newColName.trim()
    if (!clean) return
    setBusy(true)
    try {
      const color = PASTELS[collections.length % PASTELS.length]
      const { collection } = await api.createCollection({
        name: clean,
        color,
        reuseIfExists: true,
      })
      await api.batchAddVideosToCollection(collection.id, selectedIds)
      setNewColName('')
      setOpenMenu('')
      onDone?.(`Đã tạo "${collection.name}" và thêm ${count} video vào`, { clearSelection: true })
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveFromActiveCollection = async () => {
    if (!activeCollection) return
    setBusy(true)
    try {
      await api.batchRemoveVideosFromCollection(activeCollection.id, selectedIds)
      setOpenMenu('')
      onDone?.(`Đã gỡ ${count} video khỏi "${activeCollection.name}"`, { clearSelection: true })
    } finally {
      setBusy(false)
    }
  }

  const handleSetCategory = async (cat) => {
    setBusy(true)
    try {
      await api.batchUpdateVideos({ videoIds: selectedIds, categoryId: cat.id })
      setOpenMenu('')
      onDone?.(`Đã chuyển ${count} video sang loại hình "${cat.name}"`, { clearSelection: true })
    } finally {
      setBusy(false)
    }
  }

  const handleQuickCreateCategory = async (e) => {
    e.preventDefault()
    const clean = newCatName.trim()
    if (!clean) return
    setBusy(true)
    try {
      const color = PASTELS[categories.length % PASTELS.length]
      const created = await api.createCategory({ name: clean, shortLabel: clean, color })
      onCategoriesUpdated?.(created.categories || [])
      await api.batchUpdateVideos({ videoIds: selectedIds, categoryId: created.category.id })
      setNewCatName('')
      setOpenMenu('')
      onDone?.(`Đã tạo loại hình "${created.category.name}" và gắn cho ${count} video`, {
        clearSelection: true,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleApplySeries = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      const clean = seriesInput.trim()
      await api.batchUpdateVideos({ videoIds: selectedIds, seriesName: clean })
      setSeriesInput('')
      setOpenMenu('')
      onDone?.(
        clean
          ? `Đã gom ${count} video vào Series "${clean}"`
          : `Đã gỡ tên Series của ${count} video`,
        { clearSelection: true },
      )
    } finally {
      setBusy(false)
    }
  }

  const handleBatchFavorite = async () => {
    setBusy(true)
    try {
      await api.batchUpdateVideos({ videoIds: selectedIds, isFavorite: true })
      onDone?.(`Đã đánh dấu Yêu thích cho ${count} video`, { clearSelection: false })
    } finally {
      setBusy(false)
    }
  }

  const handleBatchWatchLater = async () => {
    setBusy(true)
    try {
      await api.batchUpdateVideos({ videoIds: selectedIds, watchLater: true })
      onDone?.(`Đã lưu ${count} video vào Xem sau`, { clearSelection: false })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={barRef} className="batch-dock" role="region" aria-label="Thao tác hàng loạt">
      <div className="batch-dock-left">
        <span className="batch-dock-count">{count} đã chọn</span>
        <button type="button" className="btn btn-ghost btn-xs" onClick={onSelectAll}>
          {allSelected ? 'Bỏ chọn' : `Chọn hết (${totalVisibleCount})`}
        </button>
      </div>

      <span className="batch-dock-divider" aria-hidden="true" />

      <div className="batch-dock-actions">
        {/* Quick Add to Collection */}
        <div className="popover-anchor">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy}
            onClick={() => setOpenMenu((m) => (m === 'collection' ? '' : 'collection'))}
          >
            <Icon name="folderPlus" size={14} /> Bộ sưu tập
          </button>

          {openMenu === 'collection' && (
            <div className="quick-popover batch-popover-up">
              <div className="quick-popover-head">
                <span>Thêm {count} video vào bộ sưu tập</span>
                <button type="button" className="icon-btn-xs" onClick={() => setOpenMenu('')}>
                  <Icon name="close" size={13} />
                </button>
              </div>
              <div className="quick-popover-list">
                {collections.length === 0 ? (
                  <p className="muted-note">Chưa có bộ sưu tập nào — tạo nhanh bên dưới:</p>
                ) : (
                  collections.map((col) => (
                    <button
                      key={col.id}
                      type="button"
                      className="quick-popover-item"
                      disabled={busy}
                      onClick={() => handleAddToCollection(col)}
                    >
                      <span className="col-dot" style={{ background: col.color }} />
                      <span className="truncate">{col.name}</span>
                      <em className="nav-badge">{col.videoCount}</em>
                    </button>
                  ))
                )}
              </div>
              <form className="quick-popover-create" onSubmit={handleQuickCreateCollection}>
                <div className="quick-popover-create-row">
                  <input
                    type="text"
                    placeholder="+ Tạo bộ sưu tập mới..."
                    value={newColName}
                    onChange={(e) => setNewColName(e.target.value)}
                    disabled={busy}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-xs"
                    disabled={!newColName.trim() || busy}
                  >
                    Tạo
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Quick Set Category */}
        <div className="popover-anchor">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={busy}
            onClick={() => setOpenMenu((m) => (m === 'category' ? '' : 'category'))}
          >
            <Icon name="tag" size={14} /> Loại hình
          </button>

          {openMenu === 'category' && (
            <div className="quick-popover batch-popover-up">
              <div className="quick-popover-head">
                <span>Đổi loại hình cho {count} video</span>
                <button type="button" className="icon-btn-xs" onClick={() => setOpenMenu('')}>
                  <Icon name="close" size={13} />
                </button>
              </div>
              <div className="quick-popover-list">
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className="quick-popover-item"
                    disabled={busy}
                    onClick={() => handleSetCategory(cat)}
                  >
                    <span className="col-dot" style={{ background: cat.color }} />
                    <span className="truncate">{cat.name}</span>
                  </button>
                ))}
              </div>
              <form className="quick-popover-create" onSubmit={handleQuickCreateCategory}>
                <div className="quick-popover-create-row">
                  <input
                    type="text"
                    placeholder="+ Tạo loại hình mới..."
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    disabled={busy}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-xs"
                    disabled={!newCatName.trim() || busy}
                  >
                    Tạo
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => {
            setOpenMenu('')
            onRequestPhoneAlbum?.()
          }}
          title="Đưa các video đã chọn vào 1 hoặc nhiều Album trên iPhone Photos (chống trùng lặp)"
        >
          <Icon name="smartphone" size={14} /> Album iPhone
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={() => {
            setOpenMenu('')
            onRequestRename?.()
          }}
          title="Đổi tên hàng loạt theo mẫu (vd: Tập 01, Tập 02...)"
        >
          <Icon name="edit" size={14} /> Đổi tên
        </button>

        {/* Secondary Actions grouped neatly into "Thêm ▾" to keep dock compact */}
        <div className="popover-anchor">
          <button
            type="button"
            className={`btn btn-sm ${openMenu === 'more' || openMenu === 'series' ? 'btn-rose' : 'btn-secondary'}`}
            disabled={busy}
            onClick={() => setOpenMenu((m) => (m === 'more' ? '' : 'more'))}
          >
            Thêm ▾
          </button>

          {openMenu === 'more' && (
            <div className="quick-popover batch-popover-up batch-more-popover">
              <div className="quick-popover-list">
                {!isRemoteClient && onRequestTransferDrive && (
                  <button
                    type="button"
                    className="quick-popover-item"
                    disabled={busy}
                    onClick={() => {
                      setOpenMenu('')
                      onRequestTransferDrive()
                    }}
                  >
                    <Icon name="hardDrive" size={14} />
                    <span>Lưu / Chuyển sang ổ đĩa...</span>
                  </button>
                )}
                {collections.length > 0 && (
                  <button
                    type="button"
                    className="quick-popover-item"
                    disabled={busy}
                    onClick={() => {
                      setOpenMenu('')
                      onRequestMove?.()
                    }}
                  >
                    <Icon name="folderOpen" size={14} />
                    <span>Chuyển bộ &amp; thư mục...</span>
                  </button>
                )}
                {activeCollection && (
                  <button
                    type="button"
                    className="quick-popover-item"
                    disabled={busy}
                    onClick={handleRemoveFromActiveCollection}
                  >
                    <Icon name="close" size={14} />
                    <span>Gỡ khỏi &ldquo;{activeCollection.name}&rdquo;</span>
                  </button>
                )}
                <button
                  type="button"
                  className="quick-popover-item"
                  disabled={busy}
                  onClick={() => setOpenMenu('series')}
                >
                  <Icon name="layers" size={14} />
                  <span>Gom vào Series...</span>
                </button>
                <button
                  type="button"
                  className="quick-popover-item"
                  disabled={busy}
                  onClick={handleBatchFavorite}
                >
                  <Icon name="heart" size={14} />
                  <span>Đánh dấu Yêu thích</span>
                </button>
                <button
                  type="button"
                  className="quick-popover-item"
                  disabled={busy}
                  onClick={handleBatchWatchLater}
                >
                  <Icon name="clock" size={14} />
                  <span>Thêm vào Xem sau</span>
                </button>
              </div>
            </div>
          )}

          {openMenu === 'series' && (
            <div className="quick-popover batch-popover-up">
              <div className="quick-popover-head">
                <span>Gom {count} video vào Series</span>
                <button type="button" className="icon-btn-xs" onClick={() => setOpenMenu('')}>
                  <Icon name="close" size={13} />
                </button>
              </div>
              <form className="stack-form" onSubmit={handleApplySeries}>
                <input
                  type="text"
                  className="text-input"
                  style={{ padding: '7px 10px', fontSize: 12.5 }}
                  placeholder="Tên Series (để trống để gỡ)..."
                  value={seriesInput}
                  onChange={(e) => setSeriesInput(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn btn-primary btn-xs" disabled={busy}>
                  Áp dụng
                </button>
              </form>
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn btn-danger btn-sm"
          disabled={busy}
          onClick={() => {
            setOpenMenu('')
            onRequestDelete?.()
          }}
        >
          <Icon name="trash" size={14} /> Xóa
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onClear}
          title="Hủy chọn (Esc)"
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </div>
  )
}
