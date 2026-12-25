import { formatTotalDuration } from '../utils/format'
import { Icon } from './Icons'

export function SeriesStackCard({ stack, layout = 'grid', onOpenSeries, onPlayAll }) {
  const cover = stack.coverVideo
  const cat = stack.category

  if (layout === 'list') {
    return (
      <article className="video-row series-row" onClick={() => onOpenSeries(stack)}>
        <div className="video-row-leading" />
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
            {cat && (
              <span className="cat-pill-badge">
                <span className="col-dot" style={{ background: cat.color }} />
                {cat.shortLabel}
              </span>
            )}
          </div>
          <div className="video-meta-line">
            <span>Chuỗi {stack.videos.length} video</span>
            <span>•</span>
            <span>Tổng {formatTotalDuration(stack.totalDuration)}</span>
          </div>
        </div>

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
    <article className="series-stack-wrap" onClick={() => onOpenSeries(stack)}>
      <div className="series-deck-layer layer-2" />
      <div className="series-deck-layer layer-1" />
      <div className="video-card series-front-card">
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
          <h3 className="video-title" title={stack.seriesName}>
            {stack.seriesName}
          </h3>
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
