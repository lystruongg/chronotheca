import { useEffect, useRef } from 'react'
import { Icon } from './Icons'

export function FilterPopover({
  showGroupBy,
  showSort,
  inCollection,
  groupBy,
  resolution,
  sort,
  stackSeries,
  onChangeGroupBy,
  onChangeResolution,
  onChangeSort,
  onToggleStackSeries,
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
        <span>Hiển thị &amp; Bộ lọc</span>
        <button type="button" className="icon-btn-xs" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>

      {showGroupBy && (
        <label className="field-label">
          <span>Cách nhóm danh sách</span>
          <select
            className="toolbar-select"
            value={groupBy}
            onChange={(e) => onChangeGroupBy(e.target.value)}
          >
            <option value="none">Hiển thị phẳng</option>
            <option value="collection">Nhóm theo Bộ sưu tập</option>
            <option value="category">Nhóm theo Loại hình</option>
          </select>
        </label>
      )}

      <label className="field-label">
        <span>Độ phân giải</span>
        <select
          className="toolbar-select"
          value={resolution}
          onChange={(e) => onChangeResolution(e.target.value)}
        >
          <option value="all">Mọi độ phân giải</option>
          <option value="4k">4K UHD</option>
          <option value="1080p">Full HD 1080p</option>
          <option value="720p">HD 720p</option>
          <option value="sd">SD (&lt; 720p)</option>
        </select>
      </label>

      {showSort && (
        <label className="field-label">
          <span>Sắp xếp</span>
          <select
            className="toolbar-select"
            value={sort}
            onChange={(e) => onChangeSort(e.target.value)}
          >
            {inCollection && (
              <option value="collection_order">Thứ tự tùy chỉnh (kéo thả)</option>
            )}
            <option value="recorded_desc">Mới nhất (mốc ghi)</option>
            <option value="recorded_asc">Cũ nhất (mốc ghi)</option>
            <option value="created_desc">Vừa nhập kho</option>
            <option value="duration_desc">Thời lượng dài nhất</option>
            <option value="size_desc">Dung lượng lớn nhất</option>
            <option value="rating_desc">Đánh giá cao nhất</option>
            <option value="title_asc">Tên A → Z</option>
          </select>
        </label>
      )}

      <label className="checkbox-row" style={{ paddingTop: 4 }}>
        <input
          type="checkbox"
          checked={stackSeries}
          onChange={onToggleStackSeries}
        />
        <span>Gom tập cùng Series thành thẻ xếp chồng</span>
      </label>

      <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 4 }}>
        <button type="button" className="btn btn-ghost btn-xs" onClick={onReset}>
          Đặt lại mặc định
        </button>
      </div>
    </div>
  )
}
