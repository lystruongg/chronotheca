import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import {
  formatDateInputValue,
  formatDateShort,
  formatDuration,
  formatFileSize,
  formatResolutionBadge,
} from '../utils/format'
import { CollectionTagPopover } from './CollectionTagPopover'
import { DeleteVideoModal } from './DeleteVideoModal'
import { Icon } from './Icons'
import { QuickCategoryPopover } from './QuickCategoryPopover'

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]

export function VideoPlayerModal({
  videoId,
  queue = [],
  categories = [],
  collections = [],
  activeCollection = null,
  activeCollectionTags = [],
  isRemoteClient = false,
  onSelectVideo,
  onMinimize,
  onClose,
  onVideoChanged,
  onCategoriesUpdated,
  onCollectionTagsChanged,
  onRequestPhoneAlbum,
  onRequestTransferDrive,
  onVideoDeleted,
}) {
  const videoRef = useRef(null)
  const stageRef = useRef(null)
  const subInputRef = useRef(null)
  const hideTimerRef = useRef(null)
  const lastSavedRef = useRef(0)
  const countIncrementedRef = useRef(false)
  const pendingResumeRef = useRef(null)

  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [streamRevision, setStreamRevision] = useState(0)

  // Player state
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [theaterMode, setTheaterMode] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [activeSubId, setActiveSubId] = useState('')
  const [hoverSeek, setHoverSeek] = useState(null)

  // Detail & forms state
  const [activeTab, setActiveTab] = useState('bookmarks')
  const [editingMeta, setEditingMeta] = useState(false)
  const [savingMeta, setSavingMeta] = useState(false)
  const [metaDraft, setMetaDraft] = useState({
    title: '',
    author: '',
    description: '',
    categoryId: 'other',
    seriesName: '',
    recordedAt: '',
    writeToFile: true,
    syncFilename: true,
  })
  const [tagInput, setTagInput] = useState('')
  const [showColTagPicker, setShowColTagPicker] = useState(false)
  const [showCatPicker, setShowCatPicker] = useState(false)
  const [newCatInline, setNewCatInline] = useState('')
  const [bookmarkLabel, setBookmarkLabel] = useState('')
  const [bookmarkNote, setBookmarkNote] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [toast, setToast] = useState('')

  const showToast = useCallback((msg) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200)
  }, [])

  // Load full video details (component is keyed by videoId for clean reset)
  useEffect(() => {
    let cancelled = false
    countIncrementedRef.current = false
    lastSavedRef.current = 0

    api
      .getVideo(videoId, { collectionId: activeCollection?.id || '' })
      .then(({ video }) => {
        if (cancelled) return
        setDetail(video)
        setDuration(video.duration || 0)
        setCurrentTime(video.watchPosition || 0)
        setMetaDraft({
          title: video.title,
          author: video.author || '',
          description: video.description || '',
          categoryId: video.categoryId || 'other',
          seriesName: video.seriesName || '',
          recordedAt: formatDateInputValue(video.recordedAt),
          writeToFile: true,
          syncFilename: true,
        })
        setActiveSubId(video.subtitles?.[0]?.id || '')
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Không thể tải thông tin video')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [videoId, activeCollection?.id])

  const persistProgress = useCallback(
    (forceCompleted = undefined) => {
      const el = videoRef.current
      if (!el || !detail) return
      const pos = el.currentTime || 0
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : detail.duration || 0
      const shouldIncrement = !countIncrementedRef.current && pos > 1
      if (shouldIncrement) countIncrementedRef.current = true

      api
        .saveProgress(detail.id, {
          watchPosition: pos,
          duration: dur,
          completed: forceCompleted,
          incrementCount: shouldIncrement,
        })
        .then(() => onVideoChanged?.())
        .catch(() => {})
    },
    [detail, onVideoChanged],
  )

  const queueIndex = queue.findIndex((v) => v.id === videoId)
  const prevVideo = queueIndex > 0 ? queue[queueIndex - 1] : null
  const nextVideo = queueIndex >= 0 && queueIndex < queue.length - 1 ? queue[queueIndex + 1] : null

  const togglePlay = useCallback(() => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) {
      el.play().catch(() => {})
    } else {
      el.pause()
    }
  }, [])

  const seekBy = useCallback(
    (delta) => {
      const el = videoRef.current
      if (!el) return
      const dur = Number.isFinite(el.duration) ? el.duration : duration
      el.currentTime = Math.max(0, Math.min(dur || 0, el.currentTime + delta))
      setCurrentTime(el.currentTime)
    },
    [duration],
  )

  const seekTo = useCallback((sec) => {
    const el = videoRef.current
    if (!el) return
    el.currentTime = Math.max(0, sec)
    setCurrentTime(el.currentTime)
  }, [])

  const toggleFullscreen = useCallback(() => {
    const target = stageRef.current
    if (!target) return
    if (!document.fullscreenElement) {
      target.requestFullscreen?.().catch(() => {})
    } else {
      document.exitFullscreen?.().catch(() => {})
    }
  }, [])

  const togglePip = useCallback(async () => {
    const el = videoRef.current
    if (!el || !document.pictureInPictureEnabled) return
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
      } else {
        await el.requestPictureInPicture()
      }
    } catch {
      // Ignore PiP rejections
    }
  }, [])

  const cycleSpeed = useCallback(
    (dir = 1) => {
      setPlaybackRate((prev) => {
        const idx = SPEEDS.indexOf(prev)
        const nextIdx = Math.max(0, Math.min(SPEEDS.length - 1, (idx === -1 ? 2 : idx) + dir))
        const next = SPEEDS[nextIdx]
        if (videoRef.current) videoRef.current.playbackRate = next
        showToast(`Tốc độ phát: ${next}x`)
        return next
      })
    },
    [showToast],
  )

  // Capture current video frame (either set as cover or download PNG snapshot)
  const captureCurrentFrame = useCallback(
    async (mode = 'cover') => {
      const el = videoRef.current
      if (!el || !detail || el.videoWidth === 0) return
      const canvas = document.createElement('canvas')
      if (mode === 'cover') {
        const scale = Math.min(1, 720 / el.videoWidth)
        canvas.width = Math.max(2, Math.round(el.videoWidth * scale))
        canvas.height = Math.max(2, Math.round(el.videoHeight * scale))
      } else {
        canvas.width = el.videoWidth
        canvas.height = el.videoHeight
      }
      const ctx = canvas.getContext('2d')
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height)

      if (mode === 'snapshot') {
        const dataUrl = canvas.toDataURL('image/png')
        const a = document.createElement('a')
        a.href = dataUrl
        a.download = `${detail.title.replace(/\s+/g, '_')}_${formatDuration(el.currentTime).replace(/:/g, '-')}.png`
        a.click()
        showToast('Đã tải ảnh chụp khung hình PNG')
        return
      }

      try {
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86)
        const { video } = await api.setVideoCover(detail.id, dataUrl, {
          collectionId: activeCollection?.id || '',
        })
        setDetail(video)
        onVideoChanged?.()
        showToast('Đã đặt khung hình hiện tại làm ảnh bìa')
      } catch (err) {
        showToast(err.message || 'Không thể cập nhật ảnh bìa')
      }
    },
    [activeCollection, detail, onVideoChanged, showToast],
  )

  // Sync active subtitle track with <video>.textTracks
  useEffect(() => {
    const el = videoRef.current
    if (!el || !detail) return
    const tracks = el.textTracks
    for (let i = 0; i < tracks.length; i += 1) {
      const sub = detail.subtitles?.[i]
      tracks[i].mode = sub && sub.id === activeSubId ? 'showing' : 'disabled'
    }
  }, [activeSubId, detail])

  const revealControls = useCallback(() => {
    setControlsVisible(true)
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false)
      }
    }, 2800)
  }, [])

  // Keyboard shortcuts inside cinema player
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName?.toLowerCase()
      const isTyping = tag === 'input' || tag === 'textarea' || e.target?.isContentEditable
      if (e.key === 'Escape') {
        if (showShortcuts) {
          setShowShortcuts(false)
        } else if (!document.fullscreenElement) {
          persistProgress()
          onClose()
        }
        return
      }
      if (isTyping) return

      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault()
          togglePlay()
          revealControls()
          break
        case 'ArrowLeft':
          e.preventDefault()
          seekBy(-5)
          revealControls()
          break
        case 'ArrowRight':
          e.preventDefault()
          seekBy(5)
          revealControls()
          break
        case 'j':
        case 'J':
          e.preventDefault()
          seekBy(-10)
          revealControls()
          break
        case 'l':
        case 'L':
          e.preventDefault()
          seekBy(10)
          revealControls()
          break
        case 'ArrowUp':
          e.preventDefault()
          setVolume((v) => {
            const nv = Math.min(1, Number((v + 0.1).toFixed(2)))
            if (videoRef.current) {
              videoRef.current.volume = nv
              videoRef.current.muted = false
            }
            setMuted(false)
            return nv
          })
          break
        case 'ArrowDown':
          e.preventDefault()
          setVolume((v) => {
            const nv = Math.max(0, Number((v - 0.1).toFixed(2)))
            if (videoRef.current) videoRef.current.volume = nv
            return nv
          })
          break
        case 'm':
        case 'M':
          e.preventDefault()
          setMuted((m) => {
            if (videoRef.current) videoRef.current.muted = !m
            return !m
          })
          break
        case 'f':
        case 'F':
          e.preventDefault()
          toggleFullscreen()
          break
        case 't':
        case 'T':
          e.preventDefault()
          setTheaterMode((v) => !v)
          break
        case 'p':
        case 'P':
          e.preventDefault()
          togglePip()
          break
        case 's':
        case 'S':
          e.preventDefault()
          captureCurrentFrame('cover')
          break
        case '>':
          e.preventDefault()
          cycleSpeed(1)
          break
        case '<':
          e.preventDefault()
          cycleSpeed(-1)
          break
        case 'b':
        case 'B':
          e.preventDefault()
          setActiveTab('bookmarks')
          if (videoRef.current) {
            const t = videoRef.current.currentTime || 0
            setBookmarkLabel(`Khoảnh khắc ${formatDuration(t)}`)
          }
          break
        case '?':
          e.preventDefault()
          setShowShortcuts((v) => !v)
          break
        default:
          break
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    captureCurrentFrame,
    cycleSpeed,
    onClose,
    persistProgress,
    revealControls,
    seekBy,
    showShortcuts,
    toggleFullscreen,
    togglePip,
    togglePlay,
  ])

  const handleClose = () => {
    persistProgress()
    onClose()
  }

  const handleMinimize = () => {
    if (!detail) return
    const pos = videoRef.current?.currentTime ?? currentTime
    persistProgress()
    onMinimize?.({ video: detail, startTime: pos })
  }

  const handleUpdatePatch = async (patch, toastMsg) => {
    if (!detail) return
    try {
      const res = await api.updateVideo(detail.id, patch, {
        collectionId: activeCollection?.id || '',
      })
      setDetail(res.video)
      onVideoChanged?.()
      if (toastMsg) showToast(toastMsg)
      return res
    } catch (err) {
      showToast(err.message || 'Cập nhật thất bại')
      return null
    }
  }

  const handleSaveMeta = async (e) => {
    e.preventDefault()
    if (!detail) return
    setSavingMeta(true)
    const willTouchDisk = metaDraft.writeToFile || metaDraft.syncFilename

    // Release active stream handle briefly on Windows before atomic file rewrite/rename
    if (willTouchDisk && videoRef.current) {
      pendingResumeRef.current = videoRef.current.currentTime || currentTime
      videoRef.current.pause()
      videoRef.current.removeAttribute('src')
      videoRef.current.load()
      await new Promise((r) => setTimeout(r, 140))
    }

    try {
      const res = await handleUpdatePatch({
        title: metaDraft.title,
        author: metaDraft.author,
        description: metaDraft.description,
        categoryId: metaDraft.categoryId,
        seriesName: metaDraft.seriesName,
        recordedAt: metaDraft.recordedAt ? new Date(metaDraft.recordedAt).toISOString() : undefined,
        writeToFile: metaDraft.writeToFile,
        syncFilename: metaDraft.syncFilename,
      })

      if (willTouchDisk) {
        setStreamRevision((r) => r + 1)
      }

      if (res?.fileSync) {
        if (res.fileSync.synced) {
          const engineLabel =
            res.fileSync.engine === 'ffmpeg'
              ? 'FFmpeg'
              : res.fileSync.engine === 'mp4-native'
                ? 'tệp MP4 gốc'
                : 'tệp .nfo cạnh video gốc'
          showToast(
            res.fileSync.renamed
              ? `Đã đổi tên & ghi chi tiết vào ${engineLabel}`
              : `Đã ghi chi tiết vào ${engineLabel}`,
          )
        } else {
          showToast(res.fileSync.warning || 'Đã lưu trong Chronotheca (chưa ghi được vào tệp gốc)')
        }
      } else {
        showToast('Đã lưu thông tin video')
      }
      setEditingMeta(false)
    } finally {
      setSavingMeta(false)
    }
  }

  const handleAddTag = async (e) => {
    e.preventDefault()
    const clean = tagInput.trim()
    if (!clean || !detail) return
    const names = [...(detail.tags || []).map((t) => t.name), clean]
    setTagInput('')
    await handleUpdatePatch({ tags: names }, `Đã gắn thẻ chung #${clean}`)
  }

  const handleRemoveTag = async (tagId) => {
    if (!detail) return
    const remaining = (detail.tags || []).filter((t) => t.id !== tagId).map((t) => t.name)
    await handleUpdatePatch({ tags: remaining })
  }

  const handleToggleCollection = async (collectionId) => {
    if (!detail) return
    const exists = (detail.collections || []).some((c) => c.id === collectionId)
    if (exists) {
      await api.removeVideoFromCollection(collectionId, detail.id)
    } else {
      await api.addVideoToCollection(collectionId, detail.id)
    }
    const { video } = await api.getVideo(detail.id, { collectionId: activeCollection?.id || '' })
    setDetail(video)
    onVideoChanged?.()
  }

  const handleAddBookmark = async (e) => {
    e.preventDefault()
    if (!detail || !bookmarkLabel.trim()) return
    const timeSec = videoRef.current?.currentTime ?? currentTime
    try {
      const { bookmark } = await api.addBookmark(detail.id, {
        timeSec,
        label: bookmarkLabel.trim(),
        note: bookmarkNote.trim(),
      })
      setDetail((prev) => ({
        ...prev,
        bookmarks: [...(prev.bookmarks || []), bookmark].sort((a, b) => a.timeSec - b.timeSec),
      }))
      setBookmarkLabel('')
      setBookmarkNote('')
      onVideoChanged?.()
      showToast(`Đã đánh dấu tại ${formatDuration(timeSec)}`)
    } catch (err) {
      showToast(err.message || 'Không thể thêm mốc thời gian')
    }
  }

  const handleDeleteBookmark = async (id) => {
    await api.deleteBookmark(id)
    setDetail((prev) => ({
      ...prev,
      bookmarks: (prev.bookmarks || []).filter((b) => b.id !== id),
    }))
    onVideoChanged?.()
  }

  const handleUploadSubtitle = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !detail) return
    try {
      const { subtitle } = await api.uploadSubtitle(detail.id, file)
      setDetail((prev) => ({
        ...prev,
        subtitles: [...(prev.subtitles || []), subtitle],
      }))
      setActiveSubId(subtitle.id)
      onVideoChanged?.()
      showToast(`Đã thêm phụ đề: ${subtitle.label}`)
    } catch (err) {
      showToast(err.message || 'Tải phụ đề thất bại')
    }
  }

  const handleDeleteSubtitle = async (id) => {
    await api.deleteSubtitle(id)
    setDetail((prev) => ({
      ...prev,
      subtitles: (prev.subtitles || []).filter((s) => s.id !== id),
    }))
    if (activeSubId === id) setActiveSubId('')
    onVideoChanged?.()
  }

  const releaseVideoHandle = async () => {
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.removeAttribute('src')
      videoRef.current.load()
      await new Promise((r) => setTimeout(r, 150))
    }
  }

  const handleSeekbarClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    seekTo(ratio * (duration || 0))
  }

  const handleSeekbarMove = (e) => {
    if (!duration) return
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const timeSec = ratio * duration
    const frames = detail?.previewFrames || []
    const frameUrl =
      frames.length > 0 ? frames[Math.min(frames.length - 1, Math.floor(ratio * frames.length))] : null
    setHoverSeek({ ratio, timeSec, frameUrl })
  }

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0

  return (
    <div className="cinema-overlay" role="dialog" aria-modal="true">
      <div className={`cinema-shell ${theaterMode ? 'is-theater' : ''}`}>
        <header className="cinema-topbar">
          <div className="cinema-topbar-left">
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleClose}>
              <Icon name="close" size={15} /> Quay lại thư viện
            </button>
            {detail && (
              <div className="cinema-breadcrumb">
                <span className="cinema-breadcrumb-title">{detail.title}</span>
                {formatResolutionBadge(detail.width, detail.height) && (
                  <span className="badge-res">
                    {formatResolutionBadge(detail.width, detail.height)}
                  </span>
                )}
                {detail.lastSyncedAt && (
                  <span className="badge-synced">Đã lưu tệp gốc</span>
                )}
              </div>
            )}
          </div>
          <div className="cinema-topbar-right">
            {toast && <span className="cinema-toast">{toast}</span>}
            {detail && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleMinimize}
                title="Thu nhỏ xuống góc màn hình để tiếp tục duyệt thư viện"
              >
                <Icon name="minimize" size={15} /> Thu nhỏ
              </button>
            )}
            <button
              type="button"
              className={`icon-btn ${showShortcuts ? 'is-active-rose' : ''}`}
              title="Phím tắt (?)"
              onClick={() => setShowShortcuts((v) => !v)}
            >
              <Icon name="keyboard" size={17} />
            </button>
          </div>
        </header>

        {loading && <div className="cinema-loading">Đang mở phòng chiếu Chronotheca...</div>}
        {error && !loading && <div className="cinema-loading alert-error">{error}</div>}

        {detail && !loading && (
          <div className="cinema-body">
            <div className="cinema-main-col">
              <div
                ref={stageRef}
                className={`player-stage ${controlsVisible ? 'show-controls' : ''}`}
                onMouseMove={revealControls}
                onMouseLeave={() => isPlaying && setControlsVisible(false)}
              >
                {detail.thumbnailUrl && (
                  <div
                    className="player-ambient"
                    style={{ backgroundImage: `url(${detail.thumbnailUrl})` }}
                  />
                )}

                <video
                  ref={videoRef}
                  key={`${detail.id}-${streamRevision}`}
                  className="player-video"
                  src={`${detail.streamUrl}?r=${streamRevision}`}
                  poster={detail.thumbnailUrl || undefined}
                  playsInline
                  onClick={togglePlay}
                  onDoubleClick={toggleFullscreen}
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget
                    if (Number.isFinite(el.duration) && el.duration > 0) {
                      setDuration(el.duration)
                    }
                    el.volume = volume
                    el.muted = muted
                    el.playbackRate = playbackRate
                    const resumeTarget =
                      pendingResumeRef.current !== null
                        ? pendingResumeRef.current
                        : detail.watchPosition > 1 &&
                            detail.watchPosition < (el.duration || Infinity) - 2
                          ? detail.watchPosition
                          : 0
                    pendingResumeRef.current = null
                    if (resumeTarget > 0) {
                      el.currentTime = resumeTarget
                      setCurrentTime(resumeTarget)
                    }
                    el.play().catch(() => {})
                  }}
                  onPlay={() => {
                    setIsPlaying(true)
                    revealControls()
                  }}
                  onPause={() => {
                    setIsPlaying(false)
                    setControlsVisible(true)
                    persistProgress()
                  }}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget
                    setCurrentTime(el.currentTime)
                    if (el.buffered.length > 0) {
                      setBufferedEnd(el.buffered.end(el.buffered.length - 1))
                    }
                    const now = Date.now()
                    if (now - lastSavedRef.current > 3500) {
                      lastSavedRef.current = now
                      persistProgress()
                    }
                  }}
                  onEnded={() => {
                    setIsPlaying(false)
                    setControlsVisible(true)
                    persistProgress(true)
                    if (nextVideo) {
                      showToast(`Chuyển sang: ${nextVideo.title}`)
                      setTimeout(() => onSelectVideo?.(nextVideo.id), 1200)
                    }
                  }}
                >
                  {(detail.subtitles || []).map((sub) => (
                    <track
                      key={sub.id}
                      kind="subtitles"
                      label={sub.label}
                      srcLang={sub.language || 'vi'}
                      src={sub.url}
                      default={sub.id === activeSubId}
                    />
                  ))}
                </video>

                {!isPlaying && (
                  <button
                    type="button"
                    className="player-center-play"
                    onClick={togglePlay}
                    aria-label="Phát video"
                  >
                    <Icon name="play" size={32} />
                  </button>
                )}

                {showShortcuts && (
                  <div className="shortcuts-popover" onClick={() => setShowShortcuts(false)}>
                    <h4>Phím tắt phòng chiếu</h4>
                    <div className="shortcuts-grid">
                      <span><kbd>Space</kbd> / <kbd>K</kbd></span><span>Phát / Tạm dừng</span>
                      <span><kbd>←</kbd> / <kbd>→</kbd></span><span>Tua -5s / +5s</span>
                      <span><kbd>J</kbd> / <kbd>L</kbd></span><span>Tua -10s / +10s</span>
                      <span><kbd>↑</kbd> / <kbd>↓</kbd></span><span>Tăng / Giảm âm lượng</span>
                      <span><kbd>M</kbd></span><span>Tắt / Bật tiếng</span>
                      <span><kbd>&lt;</kbd> / <kbd>&gt;</kbd></span><span>Tốc độ phát</span>
                      <span><kbd>B</kbd></span><span>Đánh dấu mốc hiện tại</span>
                      <span><kbd>S</kbd></span><span>Đặt khung hình làm ảnh bìa</span>
                      <span><kbd>T</kbd> / <kbd>F</kbd> / <kbd>P</kbd></span><span>Rạp / Toàn màn hình / PiP</span>
                    </div>
                  </div>
                )}

                <div className="player-controls">
                  <div
                    className="seekbar-wrap"
                    onClick={handleSeekbarClick}
                    onMouseMove={handleSeekbarMove}
                    onMouseLeave={() => setHoverSeek(null)}
                  >
                    {hoverSeek && (
                      <div
                        className="seekbar-tooltip"
                        style={{
                          left: `${Math.max(8, Math.min(92, hoverSeek.ratio * 100))}%`,
                        }}
                      >
                        {hoverSeek.frameUrl && <img src={hoverSeek.frameUrl} alt="" />}
                        <span>{formatDuration(hoverSeek.timeSec)}</span>
                      </div>
                    )}

                    <div className="seekbar-track">
                      <div className="seekbar-buffered" style={{ width: `${bufferedPct}%` }} />
                      <div className="seekbar-played" style={{ width: `${playedPct}%` }} />
                      {(detail.bookmarks || []).map((bm) => {
                        if (!duration) return null
                        const pct = Math.max(0, Math.min(100, (bm.timeSec / duration) * 100))
                        return (
                          <span
                            key={bm.id}
                            className="seekbar-pin"
                            style={{ left: `${pct}%` }}
                            title={`${formatDuration(bm.timeSec)} — ${bm.label}`}
                          />
                        )
                      })}
                    </div>
                  </div>

                  <div className="controls-bar">
                    <div className="controls-group">
                      <button type="button" className="ctrl-btn" onClick={togglePlay} title="Phát/Tạm dừng (Space)">
                        <Icon name={isPlaying ? 'pause' : 'play'} size={18} />
                      </button>
                      <button type="button" className="ctrl-btn" onClick={() => seekBy(-10)} title="Lùi 10s (J)">
                        <Icon name="skipBack" size={16} />
                      </button>
                      <button type="button" className="ctrl-btn" onClick={() => seekBy(10)} title="Tiến 10s (L)">
                        <Icon name="skipForward" size={16} />
                      </button>

                      <div className="volume-box">
                        <button
                          type="button"
                          className="ctrl-btn"
                          onClick={() => {
                            const nextMuted = !muted
                            setMuted(nextMuted)
                            if (videoRef.current) videoRef.current.muted = nextMuted
                          }}
                          title="Tắt tiếng (M)"
                        >
                          <Icon name={muted || volume === 0 ? 'mute' : 'volume'} size={17} />
                        </button>
                        <input
                          type="range"
                          className="volume-slider"
                          min="0"
                          max="1"
                          step="0.05"
                          value={muted ? 0 : volume}
                          onChange={(e) => {
                            const val = Number(e.target.value)
                            setVolume(val)
                            setMuted(val === 0)
                            if (videoRef.current) {
                              videoRef.current.volume = val
                              videoRef.current.muted = val === 0
                            }
                          }}
                        />
                      </div>

                      <span className="timecode">
                        {formatDuration(currentTime)} <span className="timecode-sep">/</span>{' '}
                        {formatDuration(duration)}
                      </span>
                    </div>

                    <div className="controls-group">
                      <button
                        type="button"
                        className="ctrl-pill"
                        onClick={() => {
                          setActiveTab('bookmarks')
                          setBookmarkLabel(`Mốc ${formatDuration(currentTime)}`)
                        }}
                        title="Đánh dấu mốc hiện tại (B)"
                      >
                        <Icon name="bookmark" size={14} /> Mốc
                      </button>

                      <button
                        type="button"
                        className="ctrl-btn"
                        onClick={() => captureCurrentFrame('cover')}
                        title="Đặt khung hình hiện tại làm Ảnh bìa (S)"
                      >
                        <Icon name="camera" size={16} />
                      </button>

                      <button
                        type="button"
                        className="ctrl-btn"
                        onClick={() => captureCurrentFrame('snapshot')}
                        title="Tải ảnh chụp khung hình PNG"
                      >
                        <Icon name="download" size={16} />
                      </button>

                      <select
                        className="ctrl-select"
                        value={playbackRate}
                        onChange={(e) => {
                          const rate = Number(e.target.value)
                          setPlaybackRate(rate)
                          if (videoRef.current) videoRef.current.playbackRate = rate
                        }}
                        aria-label="Tốc độ phát"
                      >
                        {SPEEDS.map((s) => (
                          <option key={s} value={s}>
                            {s}x
                          </option>
                        ))}
                      </select>

                      {detail.subtitles && detail.subtitles.length > 0 && (
                        <select
                          className="ctrl-select"
                          value={activeSubId}
                          onChange={(e) => setActiveSubId(e.target.value)}
                          aria-label="Chọn phụ đề"
                        >
                          <option value="">CC: Tắt</option>
                          {detail.subtitles.map((s) => (
                            <option key={s.id} value={s.id}>
                              CC: {s.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        className="ctrl-btn"
                        onClick={togglePip}
                        title="Hình trong hình (P)"
                      >
                        <Icon name="pip" size={17} />
                      </button>
                      <button
                        type="button"
                        className={`ctrl-btn ${theaterMode ? 'is-active' : ''}`}
                        onClick={() => setTheaterMode((v) => !v)}
                        title="Chế độ rạp chiếu (T)"
                      >
                        <Icon name="theater" size={17} />
                      </button>
                      <button
                        type="button"
                        className="ctrl-btn"
                        onClick={toggleFullscreen}
                        title="Toàn màn hình (F)"
                      >
                        <Icon name="fullscreen" size={17} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Metadata & File-Sync Editor */}
              <div className="cinema-meta-card">
                {editingMeta ? (
                  <form className="stack-form" onSubmit={handleSaveMeta}>
                    <div className="meta-edit-grid">
                      <label className="field-label">
                        <span>Tiêu đề video (Title)</span>
                        <input
                          type="text"
                          className="text-input"
                          value={metaDraft.title}
                          onChange={(e) => setMetaDraft((d) => ({ ...d, title: e.target.value }))}
                          placeholder="Tiêu đề video"
                        />
                      </label>
                      <label className="field-label">
                        <span>Tác giả / Nguồn (Author / Artist)</span>
                        <input
                          type="text"
                          className="text-input"
                          value={metaDraft.author}
                          onChange={(e) => setMetaDraft((d) => ({ ...d, author: e.target.value }))}
                          placeholder="Đạo diễn, kênh, nhóm nhạc..."
                        />
                      </label>
                    </div>

                    <div className="meta-edit-grid">
                      <label className="field-label">
                        <span>Loại hình video (Category)</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <select
                            className="text-input"
                            value={metaDraft.categoryId}
                            onChange={(e) =>
                              setMetaDraft((d) => ({ ...d, categoryId: e.target.value }))
                            }
                          >
                            {categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                          <input
                            type="text"
                            className="text-input"
                            style={{ padding: '5px 9px', fontSize: 12 }}
                            placeholder="+ Hoặc tạo loại hình mới..."
                            value={newCatInline}
                            onChange={(e) => setNewCatInline(e.target.value)}
                          />
                          <button
                            type="button"
                            className="btn btn-rose btn-xs"
                            disabled={!newCatInline.trim()}
                            onClick={async () => {
                              const clean = newCatInline.trim()
                              if (!clean) return
                              const created = await api.createCategory({
                                name: clean,
                                shortLabel: clean,
                                color: '#e48ea6',
                              })
                              onCategoriesUpdated?.(created.categories || [])
                              setMetaDraft((d) => ({ ...d, categoryId: created.category.id }))
                              setNewCatInline('')
                              showToast(`Đã tạo loại hình "${created.category.name}"`)
                            }}
                          >
                            Tạo
                          </button>
                        </div>
                      </label>
                      <label className="field-label">
                        <span>Series / Chương trình (gom tập, tùy chọn)</span>
                        <input
                          type="text"
                          className="text-input"
                          value={metaDraft.seriesName}
                          onChange={(e) =>
                            setMetaDraft((d) => ({ ...d, seriesName: e.target.value }))
                          }
                          placeholder="Ví dụ: Soshi TamTam, Running Man..."
                        />
                      </label>
                    </div>

                    <label className="field-label">
                      <span>Mô tả / Ghi chú chi tiết (Comment)</span>
                      <textarea
                        className="text-input textarea"
                        rows={3}
                        value={metaDraft.description}
                        onChange={(e) => setMetaDraft((d) => ({ ...d, description: e.target.value }))}
                        placeholder="Mô tả, ghi chú lưu trữ..."
                      />
                    </label>

                    <div className="file-sync-box">
                      <div className="file-sync-box-title">
                        <Icon name="hardDrive" size={14} /> Đồng bộ chi tiết vào tệp trên ổ đĩa
                      </div>
                      <p className="muted-note" style={{ fontSize: 11.5 }}>
                        {detail.sourceType === 'linked' ? (
                          <>
                            <strong>Tệp gốc liên kết trực tiếp:</strong> <code>{detail.storagePath}</code>
                          </>
                        ) : (
                          <>
                            <strong>Bản sao cũ trong data/:</strong> <code>{detail.storagePath}</code>.{' '}
                            <button
                              type="button"
                              className="inline-col-link"
                              style={{ fontSize: 11.5 }}
                              onClick={async () => {
                                try {
                                  const res = await api.relinkVideoFile(detail.id)
                                  if (!res.cancelled && res.video) {
                                    setDetail(res.video)
                                    setStreamRevision((r) => r + 1)
                                    onVideoChanged?.()
                                    showToast('Đã liên kết tệp gốc & giải phóng bản sao trong data/')
                                  }
                                } catch (err) {
                                  showToast(err.message || 'Không liên kết lại được')
                                }
                              }}
                            >
                              Trỏ sang tệp gốc trên máy &amp; xóa bản sao →
                            </button>
                          </>
                        )}
                      </p>
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={metaDraft.writeToFile}
                          onChange={(e) =>
                            setMetaDraft((d) => ({ ...d, writeToFile: e.target.checked }))
                          }
                        />
                        <span>
                          Ghi metadata (Title, Author, Mô tả, Tags, Năm) trực tiếp vào tệp gốc (an toàn không giảm chất lượng; hỗ trợ MP4/MOV nguyên bản &amp; mọi định dạng khi có FFmpeg)
                        </span>
                      </label>
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={metaDraft.syncFilename}
                          onChange={(e) =>
                            setMetaDraft((d) => ({ ...d, syncFilename: e.target.checked }))
                          }
                        />
                        <span>
                          Đồng bộ đổi tên tệp gốc ({detail.filename}) theo tiêu đề mới
                        </span>
                      </label>
                    </div>

                    <div className="meta-edit-row">
                      <label className="inline-date-field">
                        <span>Ngày ghi / mốc Timeline:</span>
                        <input
                          type="date"
                          className="text-input"
                          value={metaDraft.recordedAt}
                          onChange={(e) => setMetaDraft((d) => ({ ...d, recordedAt: e.target.value }))}
                        />
                      </label>
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setEditingMeta(false)}
                          disabled={savingMeta}
                        >
                          Hủy
                        </button>
                        <button type="submit" className="btn btn-primary btn-sm" disabled={savingMeta}>
                          {savingMeta ? 'Đang ghi vào tệp...' : 'Lưu chi tiết'}
                        </button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="cinema-title-row">
                      <div>
                        <div className="video-row-title-line" style={{ marginBottom: 6 }}>
                          <h2 style={{ margin: 0 }}>{detail.title}</h2>
                          {detail.category && (
                            <div className="popover-anchor">
                              <button
                                type="button"
                                className="cat-pill-badge"
                                title="Nhấn để đổi hoặc tạo loại hình mới"
                                onClick={() => setShowCatPicker((v) => !v)}
                              >
                                <span className="col-dot" style={{ background: detail.category.color }} />
                                {detail.category.name}
                              </button>
                              {showCatPicker && (
                                <QuickCategoryPopover
                                  video={detail}
                                  categories={categories}
                                  align="left"
                                  onClose={() => setShowCatPicker(false)}
                                  onCategoriesUpdated={onCategoriesUpdated}
                                  onChanged={(updated, msg) => {
                                    setDetail((prev) => ({ ...prev, ...updated }))
                                    setMetaDraft((d) => ({ ...d, categoryId: updated.categoryId }))
                                    onVideoChanged?.()
                                    if (msg) showToast(msg)
                                  }}
                                />
                              )}
                            </div>
                          )}
                          {detail.seriesName && (
                            <span className="badge-series">{detail.seriesName}</span>
                          )}
                        </div>
                        <div className="video-meta-line">
                          {detail.author && (
                            <>
                              <strong>{detail.author}</strong>
                              <span>•</span>
                            </>
                          )}
                          <span>Ngày lưu mốc: {formatDateShort(detail.recordedAt)}</span>
                          <span>•</span>
                          <span>{formatFileSize(detail.fileSize)}</span>
                          {detail.width > 0 && (
                            <>
                              <span>•</span>
                              <span>
                                {detail.width}×{detail.height}
                              </span>
                            </>
                          )}
                          <span>•</span>
                          <span>{detail.watchCount} lượt xem</span>
                        </div>
                      </div>

                      <div className="cinema-actions-bar">
                        <button
                          type="button"
                          className={`btn btn-sm ${detail.isFavorite ? 'btn-rose' : 'btn-secondary'}`}
                          onClick={() => handleUpdatePatch({ isFavorite: !detail.isFavorite })}
                        >
                          <Icon name="heart" size={14} filled={detail.isFavorite} /> Yêu thích
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${detail.watchLater ? 'btn-rose' : 'btn-secondary'}`}
                          onClick={() => handleUpdatePatch({ watchLater: !detail.watchLater })}
                        >
                          <Icon name="clock" size={14} /> Xem sau
                        </button>
                        {!isRemoteClient && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="Mở thư mục chứa tệp video trong File Explorer"
                            onClick={async () => {
                              try {
                                await api.revealVideoFile(detail.id)
                              } catch (err) {
                                showToast(err.message || 'Không mở được thư mục')
                              }
                            }}
                          >
                            <Icon name="folderOpen" size={14} /> Mở thư mục
                          </button>
                        )}
                        {!isRemoteClient && onRequestTransferDrive && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            title="Di chuyển hoặc sao lưu video này sang bất kỳ ổ đĩa / USB nào"
                            onClick={() => onRequestTransferDrive(detail, releaseVideoHandle)}
                          >
                            <Icon name="hardDrive" size={14} /> Lưu sang ổ đĩa
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          title="Đưa video này vào 1 hoặc nhiều Album trên iPhone Photos"
                          onClick={() => onRequestPhoneAlbum?.(detail)}
                        >
                          <Icon name="smartphone" size={14} /> Album iPhone
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => setEditingMeta(true)}
                        >
                          <Icon name="edit" size={14} /> Sửa chi tiết &amp; lưu gốc
                        </button>
                      </div>
                    </div>

                    {detail.description && <p className="cinema-description">{detail.description}</p>}

                    {/* Tier 1: Rating + Global Tags */}
                    <div className="cinema-taxonomy">
                      <div className="rating-picker" aria-label="Đánh giá">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            className={`star-btn ${star <= detail.rating ? 'is-lit' : ''}`}
                            onClick={() =>
                              handleUpdatePatch({ rating: detail.rating === star ? 0 : star })
                            }
                            title={`Đánh giá ${star} sao`}
                          >
                            <Icon name="star" size={15} filled={star <= detail.rating} />
                          </button>
                        ))}
                      </div>

                      <div className="tags-editor">
                        <span className="muted-label">Thẻ chung:</span>
                        {(detail.tags || []).map((tag) => (
                          <span key={tag.id} className="tag-chip">
                            #{tag.name}
                            <button
                              type="button"
                              onClick={() => handleRemoveTag(tag.id)}
                              aria-label={`Gỡ thẻ ${tag.name}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        <form className="tag-inline-form" onSubmit={handleAddTag}>
                          <input
                            type="text"
                            placeholder="+ Thêm thẻ chung..."
                            value={tagInput}
                            onChange={(e) => setTagInput(e.target.value)}
                          />
                        </form>
                      </div>
                    </div>

                    {/* Tier 2: Collection-scoped tags when opened from a collection */}
                    {activeCollection && (
                      <div className="collection-pills-row popover-anchor">
                        <span className="muted-label">
                          Tag riêng trong “{activeCollection.name}”:
                        </span>
                        {(detail.collectionTags || []).map((tag) => (
                          <span key={tag.id} className="mini-tag is-collection-tag">
                            <span className="col-dot" style={{ background: tag.color }} />
                            {tag.name}
                          </span>
                        ))}
                        <button
                          type="button"
                          className="mini-tag-add-btn"
                          onClick={() => setShowColTagPicker((v) => !v)}
                        >
                          <Icon name="plus" size={11} /> Gắn / Tạo tag riêng
                        </button>
                        {showColTagPicker && (
                          <CollectionTagPopover
                            collectionId={activeCollection.id}
                            video={detail}
                            collectionTags={activeCollectionTags}
                            align="left"
                            onClose={() => setShowColTagPicker(false)}
                            onUpdated={(res) => {
                              setDetail((prev) => ({
                                ...prev,
                                collectionTags: res.collectionTags || [],
                              }))
                              onCollectionTagsChanged?.(res.allCollectionTags || [])
                              onVideoChanged?.()
                            }}
                          />
                        )}
                      </div>
                    )}

                    {collections.length > 0 && (
                      <div className="collection-pills-row">
                        <span className="muted-label">Bộ sưu tập:</span>
                        {collections.map((col) => {
                          const active = (detail.collections || []).some((c) => c.id === col.id)
                          return (
                            <button
                              key={col.id}
                              type="button"
                              className={`col-toggle-pill ${active ? 'is-active' : ''}`}
                              onClick={() => handleToggleCollection(col.id)}
                            >
                              <span className="col-dot" style={{ background: col.color }} />
                              {col.name}
                              {active && <Icon name="check" size={12} />}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Right archival sidebar */}
            <aside className="cinema-side-col">
              <div className="side-tabs">
                <button
                  type="button"
                  className={activeTab === 'bookmarks' ? 'is-active' : ''}
                  onClick={() => setActiveTab('bookmarks')}
                >
                  Mốc ({detail.bookmarks?.length || 0})
                </button>
                <button
                  type="button"
                  className={activeTab === 'subtitles' ? 'is-active' : ''}
                  onClick={() => setActiveTab('subtitles')}
                >
                  Phụ đề ({detail.subtitles?.length || 0})
                </button>
                <button
                  type="button"
                  className={activeTab === 'queue' ? 'is-active' : ''}
                  onClick={() => setActiveTab('queue')}
                >
                  Hàng đợi ({queue.length})
                </button>
                <button
                  type="button"
                  className={activeTab === 'info' ? 'is-active' : ''}
                  onClick={() => setActiveTab('info')}
                >
                  Chi tiết
                </button>
              </div>

              {activeTab === 'bookmarks' && (
                <div className="side-panel-content">
                  <form className="bookmark-form" onSubmit={handleAddBookmark}>
                    <div className="bookmark-form-head">
                      <span>Tạo mốc tại</span>
                      <span className="timecode-pill">{formatDuration(currentTime)}</span>
                    </div>
                    <input
                      type="text"
                      className="text-input"
                      placeholder="Tên chương / khoảnh khắc..."
                      value={bookmarkLabel}
                      onChange={(e) => setBookmarkLabel(e.target.value)}
                    />
                    <input
                      type="text"
                      className="text-input"
                      placeholder="Ghi chú thêm (tùy chọn)..."
                      value={bookmarkNote}
                      onChange={(e) => setBookmarkNote(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary btn-sm" disabled={!bookmarkLabel.trim()}>
                      <Icon name="bookmark" size={14} /> Lưu mốc thời gian
                    </button>
                  </form>

                  <div className="bookmark-list">
                    {(detail.bookmarks || []).length === 0 ? (
                      <p className="muted-note">
                        Chưa có mốc nào. Nhấn phím <kbd>B</kbd> trong khi xem để đánh dấu nhanh khoảnh khắc quan trọng.
                      </p>
                    ) : (
                      detail.bookmarks.map((bm) => (
                        <div key={bm.id} className="bookmark-item" onClick={() => seekTo(bm.timeSec)}>
                          <span className="timecode-pill">{formatDuration(bm.timeSec)}</span>
                          <div className="bookmark-item-body">
                            <strong>{bm.label}</strong>
                            {bm.note && <p>{bm.note}</p>}
                          </div>
                          <button
                            type="button"
                            className="icon-btn"
                            title="Xóa mốc"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteBookmark(bm.id)
                            }}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'subtitles' && (
                <div className="side-panel-content">
                  <input
                    ref={subInputRef}
                    type="file"
                    accept=".srt,.vtt,text/vtt"
                    hidden
                    onChange={handleUploadSubtitle}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm full-width"
                    onClick={() => subInputRef.current?.click()}
                  >
                    <Icon name="subtitles" size={15} /> Thêm tệp phụ đề (.srt / .vtt)
                  </button>
                  <p className="muted-note">
                    Tệp .srt sẽ tự động được chuyển sang chuẩn WebVTT để trình phát hiển thị mượt mà.
                  </p>

                  <div className="subtitle-list">
                    {(detail.subtitles || []).map((sub) => (
                      <div
                        key={sub.id}
                        className={`subtitle-item ${activeSubId === sub.id ? 'is-active' : ''}`}
                        onClick={() => setActiveSubId((cur) => (cur === sub.id ? '' : sub.id))}
                      >
                        <div>
                          <strong>{sub.label}</strong>
                          <span>{sub.language?.toUpperCase() || 'VTT'}</span>
                        </div>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDeleteSubtitle(sub.id)
                          }}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'queue' && (
                <div className="side-panel-content">
                  <div className="queue-controls">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!prevVideo}
                      onClick={() => prevVideo && onSelectVideo?.(prevVideo.id)}
                    >
                      ← Video trước
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!nextVideo}
                      onClick={() => nextVideo && onSelectVideo?.(nextVideo.id)}
                    >
                      Video kế tiếp →
                    </button>
                  </div>
                  <div className="queue-list">
                    {queue.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`queue-item ${item.id === detail.id ? 'is-current' : ''}`}
                        onClick={() => {
                          if (item.id !== detail.id) {
                            persistProgress()
                            onSelectVideo?.(item.id)
                          }
                        }}
                      >
                        <div className="queue-thumb">
                          {item.thumbnailUrl ? (
                            <img src={item.thumbnailUrl} alt="" />
                          ) : (
                            <Icon name="film" size={14} />
                          )}
                        </div>
                        <div className="queue-meta">
                          <strong>{item.title}</strong>
                          <span>{formatDuration(item.duration)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'info' && (
                <div className="side-panel-content">
                  <dl className="tech-spec-list">
                    <div>
                      <dt>Tên tệp</dt>
                      <dd>{detail.filename}</dd>
                    </div>
                    <div>
                      <dt>Nguồn lưu trữ</dt>
                      <dd>
                        {detail.sourceType === 'linked'
                          ? 'Liên kết thư mục cục bộ'
                          : 'Lưu trong kho Chronotheca'}
                      </dd>
                    </div>
                    <div>
                      <dt>Đường dẫn</dt>
                      <dd className="mono-break">{detail.storagePath}</dd>
                    </div>
                    <div>
                      <dt>Đồng bộ tệp gốc</dt>
                      <dd>
                        {detail.lastSyncedAt
                          ? `Đã ghi vào tệp gốc (${formatDateShort(detail.lastSyncedAt)})`
                          : 'Chưa ghi metadata xuống tệp gốc'}
                      </dd>
                    </div>
                    <div>
                      <dt>Độ phân giải</dt>
                      <dd>{detail.width > 0 ? `${detail.width} × ${detail.height}` : 'Chưa xác định'}</dd>
                    </div>
                    <div>
                      <dt>Định dạng / MIME</dt>
                      <dd>
                        {detail.mimeType}
                        {detail.codec ? ` (${detail.codec})` : ''}
                      </dd>
                    </div>
                    <div>
                      <dt>Dung lượng</dt>
                      <dd>{formatFileSize(detail.fileSize)}</dd>
                    </div>
                    <div>
                      <dt>Thời lượng</dt>
                      <dd>{formatDuration(detail.duration)}</dd>
                    </div>
                    <div>
                      <dt>Mã vân tay (Hash)</dt>
                      <dd className="mono-break">{detail.fileHash?.slice(0, 20)}…</dd>
                    </div>
                  </dl>

                  <div className="danger-zone">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm full-width"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Icon name="trash" size={14} />{' '}
                      {detail.sourceType === 'linked'
                        ? 'Gỡ hoặc xóa tệp gốc...'
                        : 'Xóa video khỏi kho...'}
                    </button>
                  </div>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
      {confirmDelete && detail && (
        <DeleteVideoModal
          video={detail}
          onBeforeDelete={releaseVideoHandle}
          onClose={() => setConfirmDelete(false)}
          onDeleted={(ids, msg) => {
            setConfirmDelete(false)
            onVideoDeleted?.(ids[0] || detail.id, msg)
          }}
        />
      )}
    </div>
  )
}
