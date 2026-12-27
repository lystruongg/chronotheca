import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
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
  activeTagId = '',
  selectedColTagIds = [],
  selectionMode = false,
  isSelected = false,
  isFocused = false,
  forceOpenCollection = false,
  draggable = false,
  isDragOver = false,
  onToggleSelect,
  onFocusCard,
  onCloseForceCollection,
  onInlineRenamed,
  onClickTag,
  onClickCollectionTag,
  onOpenSeries,
  onOpen,
  onQuickEdit,
  onOpenCollection,
  onToggleFavorite,
  onToggleWatchLater,
  onCategoryChanged,
  onCategoriesUpdated,
  onCollectionsChanged,
  onRequestMoveVideo,
  onCollectionTagsUpdated,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}) {
  const titleClickTimerRef = useRef(null)
  const [scrubIndex, setScrubIndex] = useState(null)
  const [scrubRatio, setScrubRatio] = useState(0)
  const [showColPicker, setShowColPicker] = useState(false)
  const [showTagPicker, setShowTagPicker] = useState(false)
  const [showCatPicker, setShowCatPicker] = useState(false)
  const [failedThumbSrc, setFailedThumbSrc] = useState('')

  // Inline double-click rename state
  const [editingTitle, setEditingTitle] = useState(false)
  const [draftTitle, setDraftTitle] = useState(video.title)
  const [savingTitle, setSavingTitle] = useState(false)

  useEffect(() => {
    return () => {
      if (titleClickTimerRef.current) clearTimeout(titleClickTimerRef.current)
    }
  }, [])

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
    if (frames.length <= 1 && video.duration <= 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(0.999, (event.clientX - rect.left) / rect.width))
    setScrubRatio(ratio)
    if (frames.length > 1) {
      setScrubIndex(Math.min(frames.length - 1, Math.floor(ratio * frames.length)))
    } else {
      setScrubIndex(0)
    }
  }

  const handleMouseLeave = () => {
    setScrubIndex(null)
    setScrubRatio(0)
  }

  const startInlineRename = () => {
    if (titleClickTimerRef.current) {
      clearTimeout(titleClickTimerRef.current)
      titleClickTimerRef.current = null
    }
    setDraftTitle(video.title)
    setEditingTitle(true)
  }

  const cancelInlineRename = () => {
    setEditingTitle(false)
    setDraftTitle(video.title)
  }

  const commitInlineRename = async (e) => {
    e?.preventDefault()
    e?.stopPropagation()
    const clean = draftTitle.trim()
    if (!clean || clean === video.title) {
      cancelInlineRename()
      return
    }
    setSavingTitle(true)
    try {
      const res = await api.updateVideo(video.id, {
        title: clean,
        writeToFile: true,
        syncFilename: true,
      })
      setEditingTitle(false)
      onInlineRenamed?.(
        res.video,
        res.fileSync?.renamed
          ? `Đã đổi tên thành "${clean}" & cập nhật tệp gốc`
          : `Đã đổi tên thành "${clean}"`,
      )
    } catch (err) {
      onInlineRenamed?.(null, err.message || 'Không thể đổi tên video')
    } finally {
      setSavingTitle(false)
    }
  }

  const handleCardClick = (e) => {
    if (editingTitle) return
    onFocusCard?.(video.id)
    if (selectionMode || e.shiftKey || e.ctrlKey || e.metaKey) {
      e.preventDefault()
      onToggleSelect?.(video.id, e.shiftKey)
      return
    }
    onOpen(video)
  }

  const handleTitleClick = (e) => {
    e.stopPropagation()
    if (editingTitle) return
    onFocusCard?.(video.id)
    if (selectionMode || e.shiftKey || e.ctrlKey || e.metaKey) {
      onToggleSelect?.(video.id, e.shiftKey)
      return
    }
    // On touch devices (iPhone/Android), open instantly without 200ms desktop double-click delay
    const isTouch =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches
    if (isTouch) {
      onOpen(video)
      return
    }
    // Delay single-click play slightly on desktop so double-click cleanly enters inline rename
    if (titleClickTimerRef.current) clearTimeout(titleClickTimerRef.current)
    titleClickTimerRef.current = setTimeout(() => {
      titleClickTimerRef.current = null
      onOpen(video)
    }, 200)
  }

  const handleTitleDoubleClick = (e) => {
    e.stopPropagation()
    e.preventDefault()
    startInlineRename()
  }

  const effectiveColOpen = showColPicker || forceOpenCollection
  const closeColPicker = () => {
    setShowColPicker(false)
    if (forceOpenCollection) onCloseForceCollection?.()
  }

  const inAnyCollection = (video.collections || []).length > 0
  const primaryCol = (video.collections || [])[0] || null
  const extraColCount = Math.max(0, (video.collections || []).length - 1)
  const hasPopover = effectiveColOpen || showTagPicker || showCatPicker
  const hasPhoneLink = Boolean(
    video.phoneAssetName || (video.syncedPhoneAlbums && video.syncedPhoneAlbums.length > 0),
  )
  const phoneBadgeTooltip = [
    video.phoneAssetName ? `Ảnh gốc iPhone: ${video.phoneAssetName}` : '',
    video.syncedPhoneAlbums?.length > 0
      ? `Album iPhone: ${video.syncedPhoneAlbums.join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join(' • ')

  const scrubTimeLabel =
    scrubIndex !== null && video.duration > 0
      ? formatDuration(Math.round(scrubRatio * video.duration))
      : ''
  const scrubBubbleLeft = Math.max(12, Math.min(88, Math.round(scrubRatio * 100)))

  const renderInlineTitle = (extraClass = '') => {
    if (editingTitle) {
      return (
        <form
          className={`inline-rename-form ${extraClass}`}
          onSubmit={commitInlineRename}
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="text"
            className="inline-rename-input"
            value={draftTitle}
            disabled={savingTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Escape') {
                e.preventDefault()
                cancelInlineRename()
              }
            }}
            onFocus={(e) => e.target.select()}
            autoFocus
          />
          <button
            type="submit"
            className="inline-rename-btn is-save"
            disabled={savingTitle || !draftTitle.trim()}
            title="Lưu (Enter)"
          >
            <Icon name="check" size={12} />
          </button>
          <button
            type="button"
            className="inline-rename-btn"
            disabled={savingTitle}
            onClick={cancelInlineRename}
            title="Hủy (Esc)"
          >
            <Icon name="close" size={12} />
          </button>
        </form>
      )
    }

    return (
      <h3
        className={`video-title is-editable-title ${extraClass}`}
        title={`${video.title} — Nhấp đúp để đổi tên nhanh`}
        onClick={handleTitleClick}
        onDoubleClick={handleTitleDoubleClick}
      >
        {video.title}
      </h3>
    )
  }

  if (layout === 'list') {
    return (
      <article
        data-video-id={video.id}
        className={`video-row ${isSelected ? 'is-selected' : ''} ${
          isFocused ? 'is-kbd-focused' : ''
        } ${video.isVolumeOffline ? 'is-volume-offline' : ''} ${
          isDragOver ? 'is-drag-over' : ''
        } ${hasPopover ? 'has-open-popover' : ''}`}
        draggable={draggable && !editingTitle}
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
          <button
            type="button"
            className={`select-check-pill list-select-pill ${isSelected ? 'is-checked' : ''} ${
              selectionMode ? 'is-visible' : ''
            }`}
            onClick={(e) => onToggleSelect?.(video.id, e.shiftKey)}
            title="Chọn nhanh (giữ Shift để chọn cả dãy)"
            aria-label="Chọn video"
          >
            {isSelected && <Icon name="check" size={13} />}
          </button>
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
          {scrubIndex !== null ? (
            <>
              {scrubTimeLabel && (
                <span className="scrub-time-pill is-compact" style={{ left: `${scrubBubbleLeft}%` }}>
                  {scrubTimeLabel}
                </span>
              )}
              <div className="scrub-bar">
                <div className="scrub-bar-fill" style={{ width: `${Math.round(scrubRatio * 100)}%` }} />
              </div>
            </>
          ) : (
            <>
              {video.duration > 0 && (
                <span className="badge-duration">{formatDuration(video.duration)}</span>
              )}
              {progressPct > 0 && (
                <div className="card-progress">
                  <div className="card-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
              )}
            </>
          )}
        </div>

        <div className="video-row-info">
          <div className="video-row-title-line">
            {renderInlineTitle()}
            {video.seriesName && (
              <button
                type="button"
                className="badge-series is-clickable"
                title={`Xem toàn bộ series "${video.seriesName}"`}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenSeries?.(video.seriesName)
                }}
              >
                {video.seriesName}
              </button>
            )}
          </div>
          {video.description && <p className="video-row-desc">{video.description}</p>}

          <div className="video-row-submeta">
            {!activeCollectionId && primaryCol && (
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
            )}
            {hasPhoneLink && (
              <span className="badge-iphone-mini" title={phoneBadgeTooltip}>
                <Icon name="smartphone" size={11} />
                {video.syncedPhoneAlbums?.length > 0
                  ? `${video.syncedPhoneAlbums.length} Album`
                  : 'iPhone'}
              </span>
            )}

            {activeCollectionId ? (
              <div className="card-tags popover-anchor" onClick={(e) => e.stopPropagation()}>
                {(video.collectionTags || []).map((tag) => {
                  const isTagActive = selectedColTagIds.includes(tag.id)
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={`mini-tag is-collection-tag is-clickable ${
                        isTagActive ? 'is-active-filter' : ''
                      }`}
                      title={isTagActive ? `Bỏ lọc tag "${tag.name}"` : `Lọc theo tag "${tag.name}"`}
                      onClick={() => onClickCollectionTag?.(tag.id)}
                    >
                      <span className="col-dot" style={{ background: tag.color }} />
                      {tag.name}
                    </button>
                  )
                })}
                <button
                  type="button"
                  className="mini-tag-add-btn"
                  onClick={() => {
                    closeColPicker()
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
                <div className="card-tags" onClick={(e) => e.stopPropagation()}>
                  {video.tags.slice(0, 3).map((tag) => {
                    const isTagActive = activeTagId === tag.id
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        className={`mini-tag is-clickable ${isTagActive ? 'is-active-filter' : ''}`}
                        title={isTagActive ? `Bỏ lọc #${tag.name}` : `Lọc theo #${tag.name}`}
                        onClick={() => onClickTag?.(tag.id)}
                      >
                        #{tag.name}
                      </button>
                    )
                  })}
                  {video.tags.length > 3 && (
                    <span className="mini-tag">+{video.tags.length - 3}</span>
                  )}
                </div>
              )
            )}
          </div>
        </div>

        <div className="video-row-col-cat popover-anchor" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="cat-pill-badge"
            title="Nhấn để đổi loại hình video"
            onClick={() => {
              closeColPicker()
              setShowTagPicker(false)
              setShowCatPicker((v) => !v)
            }}
          >
            <span className="col-dot" style={{ background: cat.color }} />
            <span className="truncate">{cat.shortLabel}</span>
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

        <div className="video-row-col-res">
          {resBadge ? <span className="badge-res">{resBadge}</span> : <span className="row-dash">—</span>}
        </div>

        <div className="video-row-col-date">{formatDateShort(video.recordedAt)}</div>

        <div className="video-row-col-size">{formatFileSize(video.fileSize)}</div>

        <div className="video-row-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="icon-btn"
            title="Sửa nhanh tên, loại hình & lưu vào tệp (E)"
            onClick={() => onQuickEdit?.(video)}
          >
            <Icon name="edit" size={15} />
          </button>

          <div className="popover-anchor">
            <button
              type="button"
              className={`icon-btn ${inAnyCollection ? 'is-active-rose' : ''}`}
              title="Thêm nhanh vào bộ sưu tập (C)"
              onClick={() => {
                setShowTagPicker(false)
                setShowCatPicker(false)
                if (effectiveColOpen) closeColPicker()
                else setShowColPicker(true)
              }}
            >
              <Icon name="folderPlus" size={16} />
            </button>
            {effectiveColOpen && (
              <QuickCollectionPopover
                video={video}
                collections={collections}
                onClose={closeColPicker}
                onChanged={onCollectionsChanged}
                onRequestMove={onRequestMoveVideo}
              />
            )}
          </div>

          <button
            type="button"
            className={`icon-btn ${video.isFavorite ? 'is-active-fav' : ''}`}
            title={video.isFavorite ? 'Bỏ yêu thích (F)' : 'Yêu thích (F)'}
            onClick={() => onToggleFavorite(video)}
          >
            <Icon name="heart" size={16} filled={video.isFavorite} />
          </button>
          <button
            type="button"
            className={`icon-btn ${video.watchLater ? 'is-active-rose' : ''}`}
            title={video.watchLater ? 'Bỏ khỏi Xem sau (W)' : 'Lưu vào Xem sau (W)'}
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
      data-video-id={video.id}
      className={`video-card ${isSelected ? 'is-selected' : ''} ${
        isFocused ? 'is-kbd-focused' : ''
      } ${video.isVolumeOffline ? 'is-volume-offline' : ''} ${
        isDragOver ? 'is-drag-over' : ''
      } ${hasPopover ? 'has-open-popover' : ''}`}
      draggable={draggable && !editingTitle}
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
          <button
            type="button"
            className={`select-check-pill ${isSelected ? 'is-checked' : ''} ${
              selectionMode ? 'is-visible' : ''
            }`}
            onClick={(e) => {
              e.stopPropagation()
              onToggleSelect?.(video.id, e.shiftKey)
            }}
            title="Chọn nhanh (giữ Shift để chọn cả dãy)"
            aria-label="Chọn video"
          >
            {isSelected && <Icon name="check" size={13} />}
          </button>
          <button
            type="button"
            className="cat-pill-overlay"
            title="Nhấn để đổi loại hình"
            onClick={(e) => {
              e.stopPropagation()
              closeColPicker()
              setShowTagPicker(false)
              setShowCatPicker((v) => !v)
            }}
          >
            <span className="col-dot" style={{ background: cat.color }} />
            {cat.shortLabel}
          </button>
          {resBadge && <span className="badge-res">{resBadge}</span>}
          {video.subtitleCount > 0 && <span className="badge-cc">CC</span>}
          {video.isVolumeOffline && (
            <span
              className="badge-usb-offline"
              title={`Cắm lại USB ${video.volumeLabel || video.volumeDriveLetter || ''} để phát video này`}
            >
              USB đã rút
            </span>
          )}
        </div>

        <div className="thumb-quick-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="thumb-action-btn"
            title="Sửa nhanh tên, loại hình & lưu tệp (E)"
            onClick={() => onQuickEdit?.(video)}
          >
            <Icon name="edit" size={13} />
          </button>
          <button
            type="button"
            className={`thumb-action-btn ${inAnyCollection ? 'is-active-rose' : ''}`}
            title="Thêm nhanh vào bộ sưu tập (C)"
            onClick={() => {
              setShowTagPicker(false)
              setShowCatPicker(false)
              if (effectiveColOpen) closeColPicker()
              else setShowColPicker(true)
            }}
          >
            <Icon name="folderPlus" size={14} />
          </button>
          <button
            type="button"
            className={`thumb-action-btn ${video.isFavorite ? 'is-active-fav' : ''}`}
            title={video.isFavorite ? 'Bỏ yêu thích (F)' : 'Yêu thích (F)'}
            onClick={() => onToggleFavorite(video)}
          >
            <Icon name="heart" size={14} filled={video.isFavorite} />
          </button>
          <button
            type="button"
            className={`thumb-action-btn ${video.watchLater ? 'is-active-rose' : ''}`}
            title={video.watchLater ? 'Bỏ khỏi Xem sau (W)' : 'Xem sau (W)'}
            onClick={() => onToggleWatchLater(video)}
          >
            <Icon name="clock" size={14} />
          </button>
        </div>

        <div className={`thumb-play-pill ${scrubIndex !== null ? 'is-hidden' : ''}`}>
          <Icon name="play" size={18} />
        </div>

        {video.duration > 0 && scrubIndex === null && (
          <span className="badge-duration">{formatDuration(video.duration)}</span>
        )}

        {scrubIndex !== null && (
          <>
            {scrubTimeLabel && (
              <span className="scrub-time-pill" style={{ left: `${scrubBubbleLeft}%` }}>
                {scrubTimeLabel}
                {frames.length > 1 ? ` • ${scrubIndex + 1}/${frames.length}` : ''}
              </span>
            )}
            <div className="scrub-bar">
              <div className="scrub-bar-fill" style={{ width: `${Math.round(scrubRatio * 100)}%` }} />
            </div>
          </>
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

      {effectiveColOpen && (
        <div
          style={{ position: 'absolute', top: 42, right: 8, zIndex: 42 }}
          onClick={(e) => e.stopPropagation()}
        >
          <QuickCollectionPopover
            video={video}
            collections={collections}
            onClose={closeColPicker}
            onChanged={onCollectionsChanged}
            onRequestMove={onRequestMoveVideo}
          />
        </div>
      )}

      <div className="video-card-body">
        <div className="video-card-head-row">
          {renderInlineTitle()}
          {draggable && !editingTitle && (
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
          {hasPhoneLink && (
            <span className="badge-iphone-mini" title={phoneBadgeTooltip}>
              <Icon name="smartphone" size={11} />
              {video.syncedPhoneAlbums?.length > 0
                ? `${video.syncedPhoneAlbums.length} Album`
                : 'iPhone'}
            </span>
          )}
        </div>

        {activeCollectionId ? (
          <div className="card-tags popover-anchor" onClick={(e) => e.stopPropagation()}>
            {video.seriesName && (
              <button
                type="button"
                className="badge-series is-clickable"
                title={`Xem toàn bộ series "${video.seriesName}"`}
                onClick={() => onOpenSeries?.(video.seriesName)}
              >
                {video.seriesName}
              </button>
            )}
            {(video.collectionTags || []).map((tag) => {
              const isTagActive = selectedColTagIds.includes(tag.id)
              return (
                <button
                  key={tag.id}
                  type="button"
                  className={`mini-tag is-collection-tag is-clickable ${
                    isTagActive ? 'is-active-filter' : ''
                  }`}
                  title={isTagActive ? `Bỏ lọc tag "${tag.name}"` : `Lọc theo tag "${tag.name}"`}
                  onClick={() => onClickCollectionTag?.(tag.id)}
                >
                  <span className="col-dot" style={{ background: tag.color }} />
                  {tag.name}
                </button>
              )
            })}
            <button
              type="button"
              className="mini-tag-add-btn"
              onClick={() => {
                closeColPicker()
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
            <div className="card-tags" onClick={(e) => e.stopPropagation()}>
              {video.seriesName && (
                <button
                  type="button"
                  className="badge-series is-clickable"
                  title={`Xem toàn bộ series "${video.seriesName}"`}
                  onClick={() => onOpenSeries?.(video.seriesName)}
                >
                  {video.seriesName}
                </button>
              )}
              {(video.tags || []).slice(0, 3).map((tag) => {
                const isTagActive = activeTagId === tag.id
                return (
                  <button
                    key={tag.id}
                    type="button"
                    className={`mini-tag is-clickable ${isTagActive ? 'is-active-filter' : ''}`}
                    title={isTagActive ? `Bỏ lọc #${tag.name}` : `Lọc theo #${tag.name}`}
                    onClick={() => onClickTag?.(tag.id)}
                  >
                    #{tag.name}
                  </button>
                )
              })}
              {(video.tags || []).length > 3 && (
                <span className="mini-tag">+{video.tags.length - 3}</span>
              )}
            </div>
          )
        )}
      </div>
    </article>
  )
}
