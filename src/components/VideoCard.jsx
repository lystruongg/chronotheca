import { useState } from 'react'
import {
  formatDateShort,
  formatDuration,
  formatFileSize,
  formatResolutionBadge,
} from '../utils/format'
import { CollectionTagPopover } from './CollectionTagPopover'
import { Icon } from './Icons'
import { QuickCategoryPopover } from './QuickCategoryPopover'
import { QuickCollectionPopover } from './QuickCollectionPopover'

export function VideoCard({
  video,
  layout = 'grid',
  categories = [],
  collections = [],
  activeCollectionId = '',
  collectionTags = [],
  selectionMode = false,
  isSelected = false,
  draggable = false,
  isDragOver = false,
  onToggleSelect,
  onOpen,
  onQuickEdit,
  onOpenCollection,
  onToggleFavorite,
  onToggleWatchLater,
  onCategoryChanged,
  onCategoriesUpdated,
  onCollectionsChanged,
  onCollectionTagsUpdated,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}) {
  const [scrubIndex, setScrubIndex] = useState(null)
  const [scrubRatio, setScrubRatio] = useState(0)
  const [showColPicker, setShowColPicker] = useState(false)
  const [showTagPicker, setShowTagPicker] = useState(false)
  const [showCatPicker, setShowCatPicker] = useState(false)
  const [failedThumbSrc, setFailedThumbSrc] = useState('')

  const frames = video.previewFrames || []
  const displayThumb =
    scrubIndex !== null && frames[scrubIndex] ? frames[scrubIndex] : video.thumbnailUrl
  const showThumbImg = Boolean(displayThumb && displayThumb !== failedThumbSrc)
  const resBadge = formatResolutionBadge(video.width, video.height)
  const cat = video.category || { id: 'other', name: 'Khác', shortLabel: 'Khác', color: '#9e8c96' }
  const progressPct =
    video.duration > 0 && video.watchPosition > 0
      ? Math.min(100, Math.round((video.watchPosition / video.duration) * 100))
      : video.completed
        ? 100
        : 0

  const handleMouseMove = (event) => {
    if (frames.length <= 1) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(0.999, (event.clientX - rect.left) / rect.width))
    setScrubRatio(ratio)
    setScrubIndex(Math.floor(ratio * frames.length))
  }

  const handleMouseLeave = () => {
    setScrubIndex(null)
    setScrubRatio(0)
  }

  const handleCardClick = (e) => {
    if (selectionMode || e.shiftKey) {
      e.preventDefault()
      onToggleSelect?.(video.id)
      return
    }
    onOpen(video)
  }

  const inAnyCollection = (video.collections || []).length > 0
  const primaryCol = (video.collections || [])[0] || null
  const extraColCount = Math.max(0, (video.collections || []).length - 1)

  if (layout === 'list') {
    return (
      <article
        className={`video-row ${isSelected ? 'is-selected' : ''} ${isDragOver ? 'is-drag-over' : ''}`}
        draggable={draggable}
        onDragStart={(e) => onDragStart?.(e, video.id)}
        onDragOver={(e) => onDragOver?.(e, video.id)}
        onDragLeave={() => onDragLeave?.()}
        onDrop={(e) => onDrop?.(e, video.id)}
        onClick={handleCardClick}
      >
        <div className="video-row-leading" onClick={(e) => e.stopPropagation()}>
          {draggable && (
            <span className="drag-handle" title="Kéo để sắp xếp thứ tự phát">
              <Icon name="grip" size={16} />
            </span>
          )}
          {selectionMode && (
            <button
              type="button"
              className={`select-check-pill ${isSelected ? 'is-checked' : ''}`}
              onClick={() => onToggleSelect?.(video.id)}
              aria-label="Chọn video"
            >
              {isSelected && <Icon name="check" size={13} />}
            </button>
          )}
        </div>

        <div
          className="video-row-thumb"
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
        >
          {showThumbImg ? (
            <img
              src={displayThumb}
              alt={video.title}
              loading="lazy"
              onError={() => setFailedThumbSrc(displayThumb)}
            />
          ) : (
            <div className="thumb-placeholder">
              <Icon name="film" size={22} />
            </div>
          )}
          {video.duration > 0 && (
            <span className="badge-duration">{formatDuration(video.duration)}</span>
          )}
          {progressPct > 0 && (
            <div className="card-progress">
              <div className="card-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>

        <div className="video-row-info">
          <div className="video-row-title-line">
            <h3 className="video-title">{video.title}</h3>
            <div className="popover-anchor" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="cat-pill-badge"
                title="Nhấn để đổi loại hình video"
                onClick={() => {
                  setShowColPicker(false)
                  setShowTagPicker(false)
                  setShowCatPicker((v) => !v)
                }}
              >
                <span className="col-dot" style={{ background: cat.color }} />
                {cat.shortLabel}
              </button>
              {showCatPicker && (
                <QuickCategoryPopover
                  video={video}
                  categories={categories}
                  onClose={() => setShowCatPicker(false)}
                  onChanged={onCategoryChanged}
                  onCategoriesUpdated={onCategoriesUpdated}
                />
              )}
            </div>
            {resBadge && <span className="badge-res">{resBadge}</span>}
            {video.seriesName && <span className="badge-series">{video.seriesName}</span>}
          </div>
          {video.description && <p className="video-row-desc">{video.description}</p>}
          <div className="video-meta-line">
            {!activeCollectionId && primaryCol && (
              <>
                <button
                  type="button"
                  className="inline-col-link"
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpenCollection?.(primaryCol.id)
                  }}
                >
                  <span className="col-dot" style={{ background: primaryCol.color }} />
                  {primaryCol.name}
                  {extraColCount > 0 ? ` +${extraColCount}` : ''}
                </button>
                <span>•</span>
              </>
            )}
            <span>{formatDateShort(video.recordedAt)}</span>
            <span>•</span>
            <span>{formatFileSize(video.fileSize)}</span>
            {video.bookmarkCount > 0 && (
              <>
                <span>•</span>
                <span>{video.bookmarkCount} mốc</span>
              </>
            )}
          </div>

          {activeCollectionId ? (
            <div className="card-tags popover-anchor" onClick={(e) => e.stopPropagation()}>
              {(video.collectionTags || []).map((tag) => (
                <span key={tag.id} className="mini-tag is-collection-tag">
                  <span className="col-dot" style={{ background: tag.color }} />
                  {tag.name}
                </span>
              ))}
              <button
                type="button"
                className="mini-tag-add-btn"
                onClick={() => {
                  setShowColPicker(false)
                  setShowCatPicker(false)
                  setShowTagPicker((v) => !v)
                }}
              >
                <Icon name="plus" size={11} /> Tag
              </button>
              {showTagPicker && (
                <CollectionTagPopover
                  collectionId={activeCollectionId}
                  video={video}
                  collectionTags={collectionTags}
                  align="left"
                  onClose={() => setShowTagPicker(false)}
                  onUpdated={(res) => onCollectionTagsUpdated?.(video.id, res)}
                />
              )}
            </div>
          ) : (
            video.tags &&
            video.tags.length > 0 && (
              <div className="card-tags">
                {video.tags.slice(0, 2).map((tag) => (
                  <span key={tag.id} className="mini-tag">
                    #{tag.name}
                  </span>
                ))}
                {video.tags.length > 2 && (
                  <span className="mini-tag">+{video.tags.length - 2}</span>
                )}
              </div>
            )
          )}
        </div>

        <div className="video-row-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="icon-btn"
            title="Sửa nhanh tên, loại hình & lưu vào tệp"
            onClick={() => onQuickEdit?.(video)}
          >
            <Icon name="edit" size={15} />
          </button>

          <div className="popover-anchor">
            <button
              type="button"
              className={`icon-btn ${inAnyCollection ? 'is-active-rose' : ''}`}
              title="Thêm nhanh vào bộ sưu tập"
              onClick={() => {
                setShowTagPicker(false)
                setShowCatPicker(false)
                setShowColPicker((v) => !v)
              }}
            >
              <Icon name="folderPlus" size={16} />
            </button>
            {showColPicker && (
              <QuickCollectionPopover
                video={video}
                collections={collections}
                onClose={() => setShowColPicker(false)}
                onChanged={onCollectionsChanged}
              />
            )}
          </div>

          <button
            type="button"
            className={`icon-btn ${video.isFavorite ? 'is-active-fav' : ''}`}
            title={video.isFavorite ? 'Bỏ yêu thích' : 'Yêu thích'}
            onClick={() => onToggleFavorite(video)}
          >
            <Icon name="heart" size={16} filled={video.isFavorite} />
          </button>
          <button
            type="button"
            className={`icon-btn ${video.watchLater ? 'is-active-rose' : ''}`}
            title={video.watchLater ? 'Bỏ khỏi Xem sau' : 'Lưu vào Xem sau'}
            onClick={() => onToggleWatchLater(video)}
          >
            <Icon name="clock" size={16} />
          </button>
        </div>
      </article>
    )
  }

  return (
    <article
      className={`video-card ${isSelected ? 'is-selected' : ''} ${
        isDragOver ? 'is-drag-over' : ''
      } ${showColPicker || showTagPicker || showCatPicker ? 'has-open-popover' : ''}`}
      draggable={draggable}
      onDragStart={(e) => onDragStart?.(e, video.id)}
      onDragOver={(e) => onDragOver?.(e, video.id)}
      onDragLeave={() => onDragLeave?.()}
      onDrop={(e) => onDrop?.(e, video.id)}
      onClick={handleCardClick}
    >
      <div
        className="video-thumb-wrap"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        {showThumbImg ? (
          <img
            src={displayThumb}
            alt={video.title}
            loading="lazy"
            onError={() => setFailedThumbSrc(displayThumb)}
          />
        ) : (
          <div className="thumb-placeholder">
            <Icon name="film" size={28} />
            <span>{video.fileMissing ? 'Thiếu tệp video trên ổ đĩa' : 'Đang tạo ảnh bìa...'}</span>
          </div>
        )}

        <div className="thumb-scrim" />

        <div className="thumb-top-badges">
          {selectionMode && (
            <button
              type="button"
              className={`select-check-pill ${isSelected ? 'is-checked' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                onToggleSelect?.(video.id)
              }}
              aria-label="Chọn video"
            >
              {isSelected && <Icon name="check" size={13} />}
            </button>
          )}
          <button
            type="button"
            className="cat-pill-overlay"
            title="Nhấn để đổi loại hình"
            onClick={(e) => {
              e.stopPropagation()
              setShowColPicker(false)
              setShowTagPicker(false)
              setShowCatPicker((v) => !v)
            }}
          >
            <span className="col-dot" style={{ background: cat.color }} />
            {cat.shortLabel}
          </button>
          {resBadge && <span className="badge-res">{resBadge}</span>}
          {video.subtitleCount > 0 && <span className="badge-cc">CC</span>}
        </div>

        <div className="thumb-quick-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="thumb-action-btn"
            title="Sửa nhanh tên, loại hình & lưu tệp"
            onClick={() => onQuickEdit?.(video)}
          >
            <Icon name="edit" size={13} />
          </button>
          <button
            type="button"
            className={`thumb-action-btn ${inAnyCollection ? 'is-active-rose' : ''}`}
            title="Thêm nhanh vào bộ sưu tập"
            onClick={() => {
              setShowTagPicker(false)
              setShowCatPicker(false)
              setShowColPicker((v) => !v)
            }}
          >
            <Icon name="folderPlus" size={14} />
          </button>
          <button
            type="button"
            className={`thumb-action-btn ${video.isFavorite ? 'is-active-fav' : ''}`}
            title={video.isFavorite ? 'Bỏ yêu thích' : 'Yêu thích'}
            onClick={() => onToggleFavorite(video)}
          >
            <Icon name="heart" size={14} filled={video.isFavorite} />
          </button>
          <button
            type="button"
            className={`thumb-action-btn ${video.watchLater ? 'is-active-rose' : ''}`}
            title={video.watchLater ? 'Bỏ khỏi Xem sau' : 'Xem sau'}
            onClick={() => onToggleWatchLater(video)}
          >
            <Icon name="clock" size={14} />
          </button>
        </div>

        <div className="thumb-play-pill">
          <Icon name="play" size={18} />
        </div>

        {video.duration > 0 && (
          <span className="badge-duration">{formatDuration(video.duration)}</span>
        )}

        {scrubIndex !== null && frames.length > 1 && (
          <div className="scrub-bar">
            <div className="scrub-bar-fill" style={{ width: `${Math.round(scrubRatio * 100)}%` }} />
          </div>
        )}

        {progressPct > 0 && scrubIndex === null && (
          <div className="card-progress">
            <div className="card-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </div>

      {showCatPicker && (
        <div
          style={{ position: 'absolute', top: 38, left: 8, zIndex: 42 }}
          onClick={(e) => e.stopPropagation()}
        >
          <QuickCategoryPopover
            video={video}
            categories={categories}
            align="left"
            onClose={() => setShowCatPicker(false)}
            onChanged={onCategoryChanged}
            onCategoriesUpdated={onCategoriesUpdated}
          />
        </div>
      )}

      {showColPicker && (
        <div
          style={{ position: 'absolute', top: 42, right: 8, zIndex: 42 }}
          onClick={(e) => e.stopPropagation()}
        >
          <QuickCollectionPopover
            video={video}
            collections={collections}
            onClose={() => setShowColPicker(false)}
            onChanged={onCollectionsChanged}
          />
        </div>
      )}

      <div className="video-card-body">
        <div className="video-card-head-row">
          <h3 className="video-title" title={video.title}>
            {video.title}
          </h3>
          {draggable && (
            <span className="drag-handle" title="Kéo để đổi vị trí" onClick={(e) => e.stopPropagation()}>
              <Icon name="grip" size={14} />
            </span>
          )}
        </div>

        <div className="video-meta-line">
          {!activeCollectionId && primaryCol && (
            <>
              <button
                type="button"
                className="inline-col-link"
                title={primaryCol.name}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenCollection?.(primaryCol.id)
                }}
              >
                <span className="col-dot" style={{ background: primaryCol.color }} />
                <span className="inline-col-link-text">
                  {primaryCol.name}
                  {extraColCount > 0 ? ` +${extraColCount}` : ''}
                </span>
              </button>
              <span>•</span>
            </>
          )}
          <span>{formatDateShort(video.recordedAt)}</span>
          <span>•</span>
          <span>{formatFileSize(video.fileSize)}</span>
        </div>

        {activeCollectionId ? (
          <div className="card-tags popover-anchor" onClick={(e) => e.stopPropagation()}>
            {video.seriesName && <span className="badge-series">{video.seriesName}</span>}
            {(video.collectionTags || []).map((tag) => (
              <span key={tag.id} className="mini-tag is-collection-tag">
                <span className="col-dot" style={{ background: tag.color }} />
                {tag.name}
              </span>
            ))}
            <button
              type="button"
              className="mini-tag-add-btn"
              onClick={() => {
                setShowColPicker(false)
                setShowCatPicker(false)
                setShowTagPicker((v) => !v)
              }}
            >
              <Icon name="plus" size={11} /> Tag
            </button>
            {showTagPicker && (
              <CollectionTagPopover
                collectionId={activeCollectionId}
                video={video}
                collectionTags={collectionTags}
                align="left"
                onClose={() => setShowTagPicker(false)}
                onUpdated={(res) => onCollectionTagsUpdated?.(video.id, res)}
              />
            )}
          </div>
        ) : (
          (video.seriesName || (video.tags && video.tags.length > 0)) && (
            <div className="card-tags">
              {video.seriesName && <span className="badge-series">{video.seriesName}</span>}
              {(video.tags || []).slice(0, 2).map((tag) => (
                <span key={tag.id} className="mini-tag">
                  #{tag.name}
                </span>
              ))}
              {(video.tags || []).length > 2 && (
                <span className="mini-tag">+{video.tags.length - 2}</span>
              )}
            </div>
          )
        )}
      </div>
    </article>
  )
}
