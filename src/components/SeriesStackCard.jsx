import { formatTotalDuration } from '../utils/format'
import { Icon } from './Icons'

export function SeriesStackCard({
  stack,
  layout = 'grid',
  selectionMode = false,
  selectedIds = [],
  onToggleSelectSeries,
  onOpenSeries,
  onPlayAll,
}) {
  const cover = stack.coverVideo
  const cat = stack.category
  const seriesVideoIds = stack.videos.map((v) => v.id)
  const allSelected =
    seriesVideoIds.length > 0 && seriesVideoIds.every((id) => selectedIds.includes(id))

  const handleClick = (e) => {
    if (selectionMode || e.shiftKey || e.ctrlKey || e.metaKey) {
      e.preventDefault()
      onToggleSelectSeries?.(seriesVideoIds)
      return
    }
    onOpenSeries(stack)
  }

  if (layout === 'list') {
    return (
      <article
        className={`video-row series-row ${allSelected ? 'is-selected' : ''}`}
        onClick={handleClick}
      >
        <div className="video-row-leading" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`select-check-pill list-select-pill ${allSelected ? 'is-checked' : ''} ${
              selectionMode ? 'is-visible' : ''
            }`}
            onClick={() => onToggleSelectSeries?.(seriesVideoIds)}
            title="Chọn tất cả tập trong Series này"
            aria-label="Chọn Series"
          >
            {allSelected && <Icon name="check" size={13} />}
          </button>
        </div>
        <div className="video-row-thumb series-thumb-stack">
          {cover?.thumbnailUrl ? (
            <img src={cover.thumbnailUrl} alt={stack.seriesName} loading="lazy" />
          ) : (
            <div className="thumb-placeholder">
              <Icon name="film" size={22} />
            </div>
          )}
          <span className="series-count-badge">{stack.videos.length} tập</span>
        </div>

        <div className="video-row-info">
          <div className="video-row-title-line">
            <h3 className="video-title">{stack.seriesName}</h3>
            <span className="badge-series">Series</span>
          </div>
          <div className="video-meta-line">
            <span>Chuỗi {stack.videos.length} video</span>
            <span>•</span>
            <span>Tổng {formatTotalDuration(stack.totalDuration)}</span>
          </div>
        </div>

        <div className="video-row-col-cat">
          {cat ? (
            <span className="cat-pill-badge">
              <span className="col-dot" style={{ background: cat.color }} />
              <span className="truncate">{cat.shortLabel}</span>
            </span>
          ) : (
            <span className="row-dash">—</span>
          )}
        </div>

        <div className="video-row-col-res">
          <span className="row-dash">{stack.videos.length} tập</span>
        </div>

        <div className="video-row-col-date">—</div>

        <div className="video-row-col-size">{formatTotalDuration(stack.totalDuration)}</div>

        <div className="video-row-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="btn btn-rose btn-sm"
            onClick={() => onPlayAll(stack.videos)}
          >
            <Icon name="play" size={13} /> Phát chuỗi
          </button>
        </div>
      </article>
    )
  }

  return (
    <article className="series-stack-wrap" onClick={handleClick}>
      <div className="series-deck-layer layer-2" />
      <div className="series-deck-layer layer-1" />
      <div className={`video-card series-front-card ${allSelected ? 'is-selected' : ''}`}>
        <div className="video-thumb-wrap">
          {cover?.thumbnailUrl ? (
            <img src={cover.thumbnailUrl} alt={stack.seriesName} loading="lazy" />
          ) : (
            <div className="thumb-placeholder">
              <Icon name="film" size={28} />
            </div>
          )}
          <div className="thumb-scrim" />
          <div className="thumb-top-badges">
            <button
              type="button"
              className={`select-check-pill ${allSelected ? 'is-checked' : ''} ${
                selectionMode ? 'is-visible' : ''
              }`}
              onClick={(e) => {
                e.stopPropagation()
                onToggleSelectSeries?.(seriesVideoIds)
              }}
              title="Chọn tất cả tập trong Series này"
              aria-label="Chọn Series"
            >
              {allSelected && <Icon name="check" size={13} />}
            </button>
            {cat && (
              <span className="cat-pill-overlay">
                <span className="col-dot" style={{ background: cat.color }} />
                {cat.shortLabel}
              </span>
            )}
          </div>
          <span className="series-count-badge">{stack.videos.length} tập</span>
          <button
            type="button"
            className="thumb-play-pill"
            title="Phát toàn bộ chuỗi"
            onClick={(e) => {
              e.stopPropagation()
              onPlayAll(stack.videos)
            }}
          >
            <Icon name="play" size={18} />
          </button>
        </div>

        <div className="video-card-body">
          <div className="video-card-head-row">
            <h3 className="video-title" title={stack.seriesName}>
              {stack.seriesName}
            </h3>
          </div>
          <div className="video-meta-line">
            <span>Series • {stack.videos.length} video</span>
            <span>•</span>
            <span>{formatTotalDuration(stack.totalDuration)}</span>
          </div>
        </div>
      </div>
    </article>
  )
}
