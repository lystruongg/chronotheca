import { useEffect, useRef } from 'react'
import { Icon } from './Icons'

const STATUS_OPTIONS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'needs_attention', label: 'Cần chỉnh sửa' },
  { id: 'uncategorized', label: 'Chưa chọn loại' },
  { id: 'untagged', label: 'Chưa gắn tag' },
  { id: 'no_collection', label: 'Chưa vào bộ sưu tập' },
  { id: 'unsynced', label: 'Chưa lưu tệp gốc' },
  { id: 'no_series', label: 'Chưa có Series' },
  { id: 'from_iphone', label: 'Từ iPhone Photos' },
]

const WATCH_OPTIONS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'unwatched', label: 'Chưa xem' },
  { id: 'in_progress', label: 'Đang xem' },
  { id: 'completed', label: 'Đã xem' },
]

const GROUP_OPTIONS = [
  { id: 'none', label: 'Phẳng' },
  { id: 'collection', label: 'Bộ sưu tập' },
  { id: 'category', label: 'Loại hình' },
]

export function FilterPopover({
  showGroupBy,
  statusFilter,
  watchStatus,
  durationFilter,
  resolution,
  groupBy,
  stackSeries,
  includeOffline = false,
  offlineVideoCount = 0,
  onChangeStatus,
  onChangeWatchStatus,
  onChangeDuration,
  onChangeResolution,
  onChangeGroupBy,
  onToggleStackSeries,
  onToggleIncludeOffline,
  onReset,
  onClose,
}) {
  const ref = useRef(null)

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

  return (
    <div ref={ref} className="quick-popover filter-popover" onClick={(e) => e.stopPropagation()}>
      <div className="quick-popover-head">
        <span>Bộ lọc &amp; Hiển thị</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button type="button" className="btn btn-ghost btn-xs" onClick={onReset}>
            Đặt lại
          </button>
          <button type="button" className="icon-btn-xs" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>

      {/* Curation / Unedited status pills */}
      <div className="filter-section">
        <span className="filter-section-title">Tình trạng phân loại &amp; chỉnh sửa</span>
        <div className="filter-chip-grid">
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`filter-chip ${statusFilter === opt.id ? 'is-active' : ''}`}
              onClick={() => onChangeStatus(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Watch progress pills */}
      <div className="filter-section">
        <span className="filter-section-title">Trạng thái xem</span>
        <div className="filter-chip-grid">
          {WATCH_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`filter-chip ${watchStatus === opt.id ? 'is-active' : ''}`}
              onClick={() => onChangeWatchStatus(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Resolution & Duration 2-column selectors */}
      <div className="filter-two-col">
        <label className="field-label">
          <span>Độ phân giải</span>
          <select
            className="toolbar-select"
            value={resolution}
            onChange={(e) => onChangeResolution(e.target.value)}
          >
            <option value="all">Tất cả</option>
            <option value="4k">4K UHD</option>
            <option value="1080p">Full HD 1080p</option>
            <option value="720p">HD 720p</option>
            <option value="sd">SD (&lt; 720p)</option>
          </select>
        </label>

        <label className="field-label">
          <span>Thời lượng</span>
          <select
            className="toolbar-select"
            value={durationFilter}
            onChange={(e) => onChangeDuration(e.target.value)}
          >
            <option value="all">Tất cả</option>
            <option value="short">Ngắn (&lt; 5p)</option>
            <option value="medium">Vừa (5–30p)</option>
            <option value="long">Dài (&gt; 30p)</option>
          </select>
        </label>
      </div>

      {/* Group By segmented pills */}
      {showGroupBy && (
        <div className="filter-section">
          <span className="filter-section-title">Nhóm danh sách</span>
          <div className="filter-segmented">
            {GROUP_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={groupBy === opt.id ? 'is-active' : ''}
                onClick={() => onChangeGroupBy(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="checkbox-row" style={{ paddingTop: 2 }}>
        <input type="checkbox" checked={stackSeries} onChange={onToggleStackSeries} />
        <span>Gom các tập cùng Series thành thẻ xếp chồng</span>
      </label>

      {(offlineVideoCount > 0 || includeOffline) && onToggleIncludeOffline && (
        <label className="checkbox-row">
          <input type="checkbox" checked={includeOffline} onChange={onToggleIncludeOffline} />
          <span>
            Hiện <strong>{offlineVideoCount}</strong> video trên USB đã rút (xem mục lục ngoại tuyến)
          </span>
        </label>
      )}
    </div>
  )
}
