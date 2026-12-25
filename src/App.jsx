import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api/client'
import { CollectionModal } from './components/CollectionModal'
import { FilterPopover } from './components/FilterPopover'
import { FolderScannerModal } from './components/FolderScannerModal'
import { Icon } from './components/Icons'
import { MiniPlayer } from './components/MiniPlayer'
import { QuickEditModal } from './components/QuickEditModal'
import { SeriesStackCard } from './components/SeriesStackCard'
import { UploadModal } from './components/UploadModal'
import { VideoCard } from './components/VideoCard'
import { VideoPlayerModal } from './components/VideoPlayerModal'
import {
  buildSeriesStacks,
  formatFileSize,
  formatTotalDuration,
  groupVideosByCategory,
  groupVideosByCollection,
  groupVideosByTimeline,
} from './utils/format'
import { generateSampleVideo } from './utils/sampleGenerator'
import { extractVideoAssets } from './utils/videoAnalyzer'
import './App.css'

const NAV_ITEMS = [
  { id: 'all', label: 'Thư viện', icon: 'film' },
  { id: 'timeline', label: 'Dòng thời gian', icon: 'timeline' },
  { id: 'continue', label: 'Xem tiếp', icon: 'play' },
  { id: 'favorites', label: 'Yêu thích', icon: 'heart' },
  { id: 'watch_later', label: 'Xem sau', icon: 'clock' },
  { id: 'recent', label: 'Lịch sử xem', icon: 'history' },
]

const TAG_PASTELS = ['#e48ea6', '#f2a694', '#b899e8', '#7ac7b4', '#86b6f6', '#e8b679']

export default function App() {
  const searchInputRef = useRef(null)
  const analyzingIdsRef = useRef(new Set())
  const sampleCounterRef = useRef(0)

  const [theme, setTheme] = useState(() => localStorage.getItem('chronotheca-theme') || 'light')

  const [view, setView] = useState('all')
  const [selectedCollectionId, setSelectedCollectionId] = useState('')
  const [selectedCategoryId, setSelectedCategoryId] = useState('all')
  const [selectedTagId, setSelectedTagId] = useState('')

  // Global list organization modes
  const [groupBy, setGroupBy] = useState('none') // 'none' | 'collection' | 'category'
  const [stackSeries, setStackSeries] = useState(true)
  const [activeSeriesName, setActiveSeriesName] = useState('')

  // Categories & Collection-scoped tags
  const [categories, setCategories] = useState([])
  const [categoryCounts, setCategoryCounts] = useState({})
  const [scopeTotal, setScopeTotal] = useState(0)
  const [showAddCategory, setShowAddCategory] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')

  const [collectionTags, setCollectionTags] = useState([])
  const [selectedColTagIds, setSelectedColTagIds] = useState([])
  const [colTagMode, setColTagMode] = useState('all')
  const [newColTagName, setNewColTagName] = useState('')
  const [showColTagTools, setShowColTagTools] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [resolution, setResolution] = useState('all')
  const [sort, setSort] = useState('recorded_desc')
  const [layout, setLayout] = useState('grid')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Batch multi-select & drag reorder
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedVideoIds, setSelectedVideoIds] = useState([])
  const [batchTargetColId, setBatchTargetColId] = useState('')
  const [batchCategoryId, setBatchCategoryId] = useState('')
  const [batchSeriesName, setBatchSeriesName] = useState('')
  const [draggingVideoId, setDraggingVideoId] = useState('')
  const [dragOverVideoId, setDragOverVideoId] = useState('')

  const [videos, setVideos] = useState([])
  const [stats, setStats] = useState({
    totalVideos: 0,
    totalBytes: 0,
    totalDuration: 0,
    favoriteCount: 0,
    watchLaterCount: 0,
    continueCount: 0,
    collectionCount: 0,
    tagCount: 0,
    bookmarkCount: 0,
  })
  const [collections, setCollections] = useState([])
  const [tags, setTags] = useState([])
  const [toolsInfo, setToolsInfo] = useState({ ffmpeg: false, ffprobe: false })
  const [loading, setLoading] = useState(true)
  const [serverError, setServerError] = useState('')

  const [activeVideoId, setActiveVideoId] = useState(null)
  const [quickEditVideo, setQuickEditVideo] = useState(null)
  const [showFilterPopover, setShowFilterPopover] = useState(false)
  const [rescanningFolders, setRescanningFolders] = useState(false)
  const [customPlayQueue, setCustomPlayQueue] = useState(null)
  const [miniSession, setMiniSession] = useState(null)
  const [showUpload, setShowUpload] = useState(false)
  const [showFolderScanner, setShowFolderScanner] = useState(false)
  const [showCollectionModal, setShowCollectionModal] = useState(false)
  const [generatingSample, setGeneratingSample] = useState(false)
  const [windowDragging, setWindowDragging] = useState(false)
  const [bannerMsg, setBannerMsg] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('chronotheca-theme', theme)
  }, [theme])

  const notify = useCallback((msg) => {
    setBannerMsg(msg)
    setTimeout(() => setBannerMsg((cur) => (cur === msg ? '' : cur)), 3200)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200)
    return () => clearTimeout(t)
  }, [searchQuery])

  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName?.toLowerCase()
      if (e.key === '/' && !activeVideoId && tag !== 'input' && tag !== 'textarea') {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeVideoId])

  const loadTaxonomy = useCallback(async () => {
    try {
      const [colRes, tagRes, catRes, healthRes] = await Promise.all([
        api.listCollections(),
        api.listTags(),
        api.listCategories(),
        api.getHealth(),
      ])
      setCollections(colRes.collections || [])
      setTags(tagRes.tags || [])
      setCategories(catRes.categories || [])
      if (healthRes.tools) setToolsInfo(healthRes.tools)
    } catch {
      // Handled by main fetchVideos error banner
    }
  }, [])

  const fetchVideosData = useCallback(async () => {
    const apiView = view === 'timeline' ? 'all' : view
    const effectiveSort =
      view === 'timeline'
        ? 'recorded_desc'
        : selectedCollectionId && sort === 'recorded_desc'
          ? 'collection_order'
          : sort
    return api.listVideos({
      q: debouncedQuery,
      view: apiView,
      category: selectedCategoryId,
      tag: selectedTagId,
      collection: selectedCollectionId,
      collectionTag: selectedCollectionId ? selectedColTagIds.join(',') : '',
      tagMode: selectedCollectionId && selectedColTagIds.length > 1 ? colTagMode : '',
      resolution,
      sort: effectiveSort,
    })
  }, [
    debouncedQuery,
    view,
    selectedCategoryId,
    selectedTagId,
    selectedCollectionId,
    selectedColTagIds,
    colTagMode,
    resolution,
    sort,
  ])

  const loadVideos = useCallback(
    async ({ silent = true } = {}) => {
      if (!silent) setLoading(true)
      setServerError('')
      try {
        const data = await fetchVideosData()
        setVideos(data.videos || [])
        setCategoryCounts(data.categoryCounts || {})
        setScopeTotal(data.scopeTotal ?? (data.videos || []).length)
        if (data.stats) setStats(data.stats)
      } catch (err) {
        setServerError(err.message || 'Không thể kết nối máy chủ Chronotheca')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [fetchVideosData],
  )

  const refreshAll = useCallback(
    async ({ silent = true } = {}) => {
      const tasks = [loadVideos({ silent }), loadTaxonomy()]
      if (selectedCollectionId) {
        tasks.push(
          api
            .listCollectionTags(selectedCollectionId)
            .then((res) => setCollectionTags(res.tags || []))
            .catch(() => {}),
        )
      }
      await Promise.all(tasks)
    },
    [loadVideos, loadTaxonomy, selectedCollectionId],
  )

  useEffect(() => {
    let cancelled = false
    Promise.all([api.listCollections(), api.listTags(), api.listCategories(), api.getHealth()])
      .then(([colRes, tagRes, catRes, healthRes]) => {
        if (cancelled) return
        setCollections(colRes.collections || [])
        setTags(tagRes.tags || [])
        setCategories(catRes.categories || [])
        if (healthRes.tools) setToolsInfo(healthRes.tools)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchVideosData()
      .then((data) => {
        if (cancelled) return
        setVideos(data.videos || [])
        setCategoryCounts(data.categoryCounts || {})
        setScopeTotal(data.scopeTotal ?? (data.videos || []).length)
        if (data.stats) setStats(data.stats)
        setServerError('')
      })
      .catch((err) => {
        if (cancelled) return
        setServerError(err.message || 'Không thể kết nối máy chủ Chronotheca')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [fetchVideosData])

  useEffect(() => {
    if (!selectedCollectionId) return
    let cancelled = false
    api
      .listCollectionTags(selectedCollectionId)
      .then((res) => {
        if (!cancelled) setCollectionTags(res.tags || [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [selectedCollectionId])

  useEffect(() => {
    const missing = videos.filter(
      (v) =>
        !v.fileMissing &&
        (!v.thumbnailUrl || (v.previewFrames || []).length === 0 || v.duration === 0) &&
        !analyzingIdsRef.current.has(v.id),
    )
    if (missing.length === 0) return

    let cancelled = false
    const run = async () => {
      for (const vid of missing.slice(0, 4)) {
        if (cancelled) break
        analyzingIdsRef.current.add(vid.id)
        try {
          const assets = await extractVideoAssets(vid.streamUrl)
          if (assets.thumbnailDataUrl || assets.duration > 0) {
            const { video: updated } = await api.saveAssets(vid.id, assets)
            if (!cancelled && updated) {
              setVideos((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
            }
          }
        } catch {
          // Skip unplayable codecs quietly
        }
      }
    }
    run()

    return () => {
      cancelled = true
    }
  }, [videos])

  const openCollection = (colId) => {
    setSelectedCollectionId(colId)
    setSelectedTagId('')
    setSelectedCategoryId('all')
    setSelectedColTagIds([])
    setActiveSeriesName('')
    setGroupBy('none')
    setView('all')
    setSort('collection_order')
    setShowColTagTools(false)
    setSidebarOpen(false)
  }

  const openNavView = (navId) => {
    setView(navId)
    setSelectedCollectionId('')
    setSelectedTagId('')
    setSelectedColTagIds([])
    setActiveSeriesName('')
    setCollectionTags([])
    if (sort === 'collection_order') setSort('recorded_desc')
    setSidebarOpen(false)
  }

  const handleToggleFavorite = async (video) => {
    const { video: updated } = await api.updateVideo(video.id, {
      isFavorite: !video.isFavorite,
    })
    setVideos((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
    loadVideos()
  }

  const handleToggleWatchLater = async (video) => {
    const { video: updated } = await api.updateVideo(video.id, {
      watchLater: !video.watchLater,
    })
    setVideos((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
    loadVideos()
  }

  const handleDeleteCollection = async (col) => {
    await api.deleteCollection(col.id)
    if (selectedCollectionId === col.id) {
      setSelectedCollectionId('')
      setSelectedColTagIds([])
      setCollectionTags([])
    }
    await refreshAll()
    notify(`Đã xóa bộ sưu tập "${col.name}"`)
  }

  const handleCreateCustomCategory = async (e) => {
    e.preventDefault()
    const clean = newCategoryName.trim()
    if (!clean) return
    const color = TAG_PASTELS[categories.length % TAG_PASTELS.length]
    const res = await api.createCategory({ name: clean, shortLabel: clean, color })
    setCategories(res.categories || [])
    setNewCategoryName('')
    setShowAddCategory(false)
    notify(`Đã thêm loại hình "${clean}"`)
  }

  const handleCreateCollectionTag = async (e) => {
    e.preventDefault()
    const clean = newColTagName.trim()
    if (!clean || !selectedCollectionId) return
    const color = TAG_PASTELS[collectionTags.length % TAG_PASTELS.length]
    const res = await api.createCollectionTag(selectedCollectionId, { name: clean, color })
    setCollectionTags(res.tags || [])
    setNewColTagName('')
    notify(`Đã tạo tag phụ "${clean}" trong bộ sưu tập`)
  }

  const handleDeleteCollectionTag = async (tagId) => {
    if (!selectedCollectionId) return
    const res = await api.deleteCollectionTag(selectedCollectionId, tagId)
    setCollectionTags(res.tags || [])
    setSelectedColTagIds((prev) => prev.filter((id) => id !== tagId))
    loadVideos()
  }

  const toggleColTagFilter = (tagId) => {
    setSelectedColTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    )
  }

  const handleToggleSelectVideo = (vid) => {
    setSelectionMode(true)
    setSelectedVideoIds((prev) =>
      prev.includes(vid) ? prev.filter((id) => id !== vid) : [...prev, vid],
    )
  }

  const handleBatchAddToCollection = async () => {
    if (!batchTargetColId || selectedVideoIds.length === 0) return
    await api.batchAddVideosToCollection(batchTargetColId, selectedVideoIds)
    const col = collections.find((c) => c.id === batchTargetColId)
    setSelectedVideoIds([])
    setSelectionMode(false)
    await refreshAll()
    notify(`Đã thêm ${selectedVideoIds.length} video vào "${col?.name || 'bộ sưu tập'}"`)
  }

  const handleBatchUpdateMeta = async () => {
    if (selectedVideoIds.length === 0 || (!batchCategoryId && !batchSeriesName.trim())) return
    const payload = { videoIds: selectedVideoIds }
    if (batchCategoryId) payload.categoryId = batchCategoryId
    if (batchSeriesName.trim()) payload.seriesName = batchSeriesName.trim()
    await api.batchUpdateVideos(payload)
    setSelectedVideoIds([])
    setBatchCategoryId('')
    setBatchSeriesName('')
    setSelectionMode(false)
    await refreshAll()
    notify(`Đã cập nhật loại hình / series cho ${payload.videoIds.length} video`)
  }

  const handleBatchDelete = async () => {
    if (selectedVideoIds.length === 0) return
    for (const vid of selectedVideoIds) {
      await api.deleteVideo(vid).catch(() => {})
    }
    const count = selectedVideoIds.length
    setSelectedVideoIds([])
    setSelectionMode(false)
    await refreshAll()
    notify(`Đã xóa ${count} video khỏi thư viện`)
  }

  const canDragReorder =
    Boolean(selectedCollectionId) &&
    sort === 'collection_order' &&
    !debouncedQuery &&
    selectedCategoryId === 'all' &&
    selectedColTagIds.length === 0 &&
    !activeSeriesName

  const handleCardDrop = async (e, targetVideoId) => {
    e.preventDefault()
    setDragOverVideoId('')
    if (!canDragReorder || !draggingVideoId || draggingVideoId === targetVideoId) {
      setDraggingVideoId('')
      return
    }
    const fromIdx = videos.findIndex((v) => v.id === draggingVideoId)
    const toIdx = videos.findIndex((v) => v.id === targetVideoId)
    setDraggingVideoId('')
    if (fromIdx === -1 || toIdx === -1) return

    const reordered = [...videos]
    const [moved] = reordered.splice(fromIdx, 1)
    reordered.splice(toIdx, 0, moved)
    setVideos(reordered)
    await api.reorderCollectionVideos(
      selectedCollectionId,
      reordered.map((v) => v.id),
    )
    notify('Đã lưu thứ tự phát trong bộ sưu tập')
  }

  const handleGenerateSample = async () => {
    if (generatingSample) return
    setGeneratingSample(true)
    try {
      const idx = sampleCounterRef.current++
      notify('Đang tạo thước phim mẫu 5 giây...')
      const { file, preset } = await generateSampleVideo(idx, 5200)
      const uploaded = await api.uploadVideoFile(file, { title: preset.title })
      const videoId = uploaded.video.id

      const assets = await extractVideoAssets(file)
      await api.saveAssets(videoId, assets)
      const sampleCats = ['mv', 'reality', 'magazine']
      await api.updateVideo(videoId, {
        author: 'Chronotheca Studio',
        description: preset.description,
        categoryId: sampleCats[idx % sampleCats.length],
        tags: [preset.tag, 'Mẫu thử'],
      })
      await api.addBookmark(videoId, {
        timeSec: 1.8,
        label: 'Khoảnh khắc Pastel Rose',
        note: 'Mốc thời gian tạo tự động để minh họa tính năng đánh dấu',
      })

      await refreshAll()
      notify(`Đã tạo và lưu "${preset.title}"`)
    } catch (err) {
      notify(err.message || 'Không thể tạo video mẫu')
    } finally {
      setGeneratingSample(false)
    }
  }

  const handleRescanAllFolders = async () => {
    if (rescanningFolders) return
    setRescanningFolders(true)
    try {
      const res = await api.rescanAllFolders()
      if (res.scannedCount === 0) {
        setShowFolderScanner(true)
        notify('Chưa có thư mục nào được liên kết — hãy thêm thư mục để quét')
      } else {
        await refreshAll()
        notify(
          res.totalAdded > 0
            ? `Đã quét ${res.scannedCount} thư mục: thêm ${res.totalAdded} video mới`
            : `Đã quét ${res.scannedCount} thư mục: tất cả video đều đã được cập nhật`,
        )
      }
    } catch (err) {
      notify(err.message || 'Quét lại thư mục thất bại')
    } finally {
      setRescanningFolders(false)
    }
  }

  const handleDirectDrop = async (e) => {
    e.preventDefault()
    setWindowDragging(false)
    if (draggingVideoId) return
    const files = Array.from(e.dataTransfer?.files || []).filter(
      (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|ogv)$/i.test(f.name),
    )
    if (files.length === 0) return

    const targetCol = collections.find((c) => c.id === selectedCollectionId) || null
    notify(
      targetCol
        ? `Đang nhập ${files.length} video vào "${targetCol.name}"...`
        : `Đang nhập ${files.length} video...`,
    )
    let count = 0
    for (const file of files) {
      try {
        const res = await api.uploadVideoFile(file)
        if (targetCol && res.video?.id) {
          await api.addVideoToCollection(targetCol.id, res.video.id).catch(() => {})
        }
        if (!res.duplicate) {
          count += 1
          const assets = await extractVideoAssets(file).catch(() => null)
          if (assets) await api.saveAssets(res.video.id, assets).catch(() => {})
        }
      } catch {
        // Continue with remaining files
      }
    }
    await refreshAll()
    if (count > 0) {
      notify(
        targetCol
          ? `Đã thêm ${count} video vào "${targetCol.name}"`
          : `Đã thêm ${count} video vào Chronotheca`,
      )
    } else if (targetCol) {
      notify(`Đã gắn các video này vào "${targetCol.name}"`)
    } else {
      notify('Các video này đã có trong thư viện')
    }
  }

  // Filter down to active Series stack when drilled into a series
  const displayedVideos = useMemo(() => {
    if (!activeSeriesName) return videos
    const target = activeSeriesName.toLowerCase()
    return videos.filter((v) => (v.seriesName || '').trim().toLowerCase() === target)
  }, [videos, activeSeriesName])

  const timelineGroups = useMemo(() => groupVideosByTimeline(displayedVideos), [displayedVideos])
  const collectionGroups = useMemo(() => groupVideosByCollection(displayedVideos), [displayedVideos])
  const categoryGroups = useMemo(
    () => groupVideosByCategory(displayedVideos, categories),
    [displayedVideos, categories],
  )

  const activeCollection = collections.find((c) => c.id === selectedCollectionId) || null
  const activeTag = tags.find((t) => t.id === selectedTagId)

  // Inside a collection, show only categories that actually have videos (plus currently selected) to keep tabs ultra clean!
  // In Global List, show all categories with counts so users can jump immediately.
  const visibleCategoryTabs = useMemo(() => {
    if (activeCollection) {
      return categories.filter(
        (c) => (categoryCounts[c.id] || 0) > 0 || c.id === selectedCategoryId,
      )
    }
    return categories
  }, [activeCollection, categories, categoryCounts, selectedCategoryId])

  const pageTitle = activeSeriesName
    ? activeSeriesName
    : activeCollection
      ? activeCollection.name
      : activeTag
        ? `#${activeTag.name}`
        : NAV_ITEMS.find((n) => n.id === view)?.label || 'Thư viện'

  const playQueue = (list) => {
    if (!list || list.length === 0) return
    setMiniSession(null)
    setCustomPlayQueue(list)
    setActiveVideoId(list[0].id)
  }

  const renderVideoCard = (video) => (
    <VideoCard
      key={video.id}
      video={video}
      layout={layout}
      categories={categories}
      collections={collections}
      activeCollectionId={selectedCollectionId}
      collectionTags={collectionTags}
      selectionMode={selectionMode}
      isSelected={selectedVideoIds.includes(video.id)}
      draggable={canDragReorder}
      isDragOver={dragOverVideoId === video.id}
      onToggleSelect={handleToggleSelectVideo}
      onOpen={(v) => {
        setMiniSession(null)
        setCustomPlayQueue(null)
        setActiveVideoId(v.id)
      }}
      onQuickEdit={(v) => setQuickEditVideo(v)}
      onOpenCollection={openCollection}
      onToggleFavorite={handleToggleFavorite}
      onToggleWatchLater={handleToggleWatchLater}
      onCategoryChanged={(updated, msg) => {
        setVideos((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
        loadVideos()
        if (msg) notify(msg)
      }}
      onCategoriesUpdated={(nextCats) => setCategories(nextCats)}
      onCollectionsChanged={(msg) => {
        refreshAll()
        if (msg) notify(msg)
      }}
      onCollectionTagsUpdated={(vid, res) => {
        setVideos((prev) =>
          prev.map((item) =>
            item.id === vid ? { ...item, collectionTags: res.collectionTags || [] } : item,
          ),
        )
        setCollectionTags(res.allCollectionTags || [])
        if (selectedColTagIds.length > 0) loadVideos()
      }}
      onDragStart={(_, vid) => setDraggingVideoId(vid)}
      onDragOver={(e, vid) => {
        if (!canDragReorder || !draggingVideoId) return
        e.preventDefault()
        setDragOverVideoId(vid)
      }}
      onDragLeave={() => setDragOverVideoId('')}
      onDrop={handleCardDrop}
    />
  )

  const renderItemsGrid = (list) => {
    const shouldStack = stackSeries && !activeSeriesName && !selectionMode
    const items = shouldStack ? buildSeriesStacks(list) : list.map((v) => ({ type: 'video', key: v.id, video: v }))

    return (
      <div className={layout === 'list' ? 'video-list' : 'video-grid'}>
        {items.map((entry) =>
          entry.type === 'series' ? (
            <SeriesStackCard
              key={entry.key}
              stack={entry}
              layout={layout}
              onOpenSeries={(stack) => setActiveSeriesName(stack.seriesName)}
              onPlayAll={(seriesVideos) => playQueue(seriesVideos)}
            />
          ) : (
            renderVideoCard(entry.video)
          ),
        )}
      </div>
    )
  }

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        if (!draggingVideoId && e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault()
          setWindowDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setWindowDragging(false)
      }}
      onDrop={handleDirectDrop}
    >
      {windowDragging && !showUpload && (
        <div className="global-drop-overlay" onDragLeave={() => setWindowDragging(false)}>
          <div className="global-drop-card">
            <Icon name="upload" size={40} />
            <strong>Thả video vào Chronotheca để lưu trữ ngay</strong>
            <span>Tự động nhận diện Loại hình (MV, Teaser, Gameshow, Show...), tạo ảnh bìa và storyboard</span>
          </div>
        </div>
      )}

      {/* Left Archival Sidebar */}
      <aside className={`sidebar ${sidebarOpen ? 'is-open' : ''}`}>
        <div className="brand-header">
          <div className="brand-mark">
            <span className="brand-glyph">
              <Icon name="play" size={14} />
            </span>
            <div>
              <h1>CHRONOTHECA</h1>
              <span>Kho lưu trữ &amp; chiếu video</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn mobile-only"
            onClick={() => setSidebarOpen(false)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="sidebar-cta">
          <div className="sidebar-cta-row">
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              onClick={() => setShowFolderScanner(true)}
              title="Liên kết trực tiếp thư mục video gốc trên máy — không nhân đôi dung lượng"
            >
              <Icon name="folder" size={16} /> Quét thư mục máy
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-icon-sq"
              onClick={handleRescanAllFolders}
              disabled={rescanningFolders}
              title="Quét lại toàn bộ thư mục đã liên kết để cập nhật video mới"
            >
              <Icon name="refresh" size={16} />
            </button>
          </div>
          <button type="button" className="btn btn-secondary full-width" onClick={() => setShowUpload(true)}>
            <Icon name="upload" size={16} /> Tải video lên
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="sidebar-section-label">Khám phá</div>
          {NAV_ITEMS.map((item) => {
            const active = view === item.id && !selectedCollectionId && !selectedTagId
            const count =
              item.id === 'all'
                ? stats.totalVideos
                : item.id === 'continue'
                  ? stats.continueCount
                  : item.id === 'favorites'
                    ? stats.favoriteCount
                    : item.id === 'watch_later'
                      ? stats.watchLaterCount
                      : null

            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                onClick={() => openNavView(item.id)}
              >
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
                {count !== null && count > 0 && <em className="nav-badge">{count}</em>}
              </button>
            )
          })}
        </nav>

        <div className="sidebar-section">
          <div className="sidebar-section-head">
            <span className="sidebar-section-label">Bộ sưu tập</span>
            <button
              type="button"
              className="icon-btn-xs"
              title="Tạo bộ sưu tập mới"
              onClick={() => setShowCollectionModal(true)}
            >
              <Icon name="plus" size={14} />
            </button>
          </div>
          {collections.length === 0 ? (
            <button
              type="button"
              className="sidebar-empty-link"
              onClick={() => setShowCollectionModal(true)}
            >
              + Tạo bộ sưu tập đầu tiên
            </button>
          ) : (
            <div className="sidebar-list">
              {collections.map((col) => (
                <div
                  key={col.id}
                  className={`nav-item-wrap ${selectedCollectionId === col.id ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className={`nav-item ${selectedCollectionId === col.id ? 'is-active' : ''}`}
                    onClick={() => openCollection(col.id)}
                  >
                    <span className="col-dot" style={{ background: col.color }} />
                    <span className="truncate">{col.name}</span>
                    <em className="nav-badge">{col.videoCount}</em>
                  </button>
                  <button
                    type="button"
                    className="nav-item-del"
                    title="Xóa bộ sưu tập"
                    onClick={() => handleDeleteCollection(col)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {tags.length > 0 && (
          <div className="sidebar-section">
            <div className="sidebar-section-label">Thẻ mở rộng</div>
            <div className="sidebar-tags">
              {tags.slice(0, 14).map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  className={`sidebar-tag-pill ${selectedTagId === tag.id ? 'is-active' : ''}`}
                  onClick={() => {
                    setSelectedTagId((cur) => (cur === tag.id ? '' : tag.id))
                    setSelectedCollectionId('')
                    setSelectedColTagIds([])
                    setActiveSeriesName('')
                    setSidebarOpen(false)
                  }}
                >
                  #{tag.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="sidebar-footer">
          <div className="vault-stats">
            <div className="vault-stats-head">
              <span>Kho lưu trữ cục bộ</span>
              <span
                className="engine-pill"
                title={toolsInfo.ffmpeg ? 'Có FFmpeg' : 'MP4 Native + Web Engine'}
              >
                {toolsInfo.ffmpeg ? 'FFmpeg' : 'MP4 Native'}
              </span>
            </div>
            <div className="vault-stats-grid">
              <div>
                <strong>{stats.totalVideos}</strong>
                <span>Video</span>
              </div>
              <div>
                <strong>{formatTotalDuration(stats.totalDuration)}</strong>
                <span>Thời lượng</span>
              </div>
              <div>
                <strong>{formatFileSize(stats.totalBytes)}</strong>
                <span>Dung lượng</span>
              </div>
            </div>
            <a className="vault-export-link" href="/api/export" download>
              <Icon name="download" size={13} /> Sao lưu metadata (.json)
            </a>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="main-stage">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-only"
              onClick={() => setSidebarOpen(true)}
            >
              <Icon name="menu" size={20} />
            </button>
            <div className="search-box">
              <Icon name="search" size={16} />
              <input
                ref={searchInputRef}
                type="search"
                placeholder="Tìm video, loại hình (MV, Gameshow...), series, #thẻ... (phím /)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                >
                  ×
                </button>
              )}
            </div>
          </div>

          <div className="topbar-right">
            <div className="popover-anchor">
              <button
                type="button"
                className={`btn btn-sm ${
                  showFilterPopover ||
                  groupBy !== 'none' ||
                  resolution !== 'all' ||
                  (sort !== 'recorded_desc' && sort !== 'collection_order')
                    ? 'btn-rose'
                    : 'btn-secondary'
                }`}
                onClick={() => setShowFilterPopover((v) => !v)}
                title="Bộ lọc, sắp xếp và cách nhóm danh sách"
              >
                <Icon name="sliders" size={15} /> Bộ lọc
              </button>
              {showFilterPopover && (
                <FilterPopover
                  showGroupBy={!activeCollection && view !== 'timeline' && !activeSeriesName}
                  showSort={view !== 'timeline'}
                  inCollection={Boolean(selectedCollectionId)}
                  groupBy={groupBy}
                  resolution={resolution}
                  sort={sort}
                  stackSeries={stackSeries}
                  onChangeGroupBy={setGroupBy}
                  onChangeResolution={setResolution}
                  onChangeSort={setSort}
                  onToggleStackSeries={() => setStackSeries((v) => !v)}
                  onReset={() => {
                    setGroupBy('none')
                    setResolution('all')
                    setSort(selectedCollectionId ? 'collection_order' : 'recorded_desc')
                    setStackSeries(true)
                  }}
                  onClose={() => setShowFilterPopover(false)}
                />
              )}
            </div>

            <button
              type="button"
              className={`btn btn-sm ${selectionMode ? 'btn-rose' : 'btn-ghost'}`}
              onClick={() => {
                setSelectionMode((v) => !v)
                setSelectedVideoIds([])
              }}
              title="Chọn nhiều video để đổi loại hình / series hoặc thêm vào bộ sưu tập hàng loạt"
            >
              <Icon name="checkSquare" size={15} /> Chọn
            </button>

            <div className="view-toggle">
              <button
                type="button"
                className={layout === 'grid' ? 'is-active' : ''}
                onClick={() => setLayout('grid')}
                title="Chế độ lưới"
              >
                <Icon name="grid" size={16} />
              </button>
              <button
                type="button"
                className={layout === 'list' ? 'is-active' : ''}
                onClick={() => setLayout('list')}
                title="Chế độ danh sách"
              >
                <Icon name="list" size={16} />
              </button>
            </div>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              title={theme === 'light' ? 'Chuyển sang Velvet Rose (Tối)' : 'Chuyển sang Rose Pearl (Sáng)'}
            >
              <Icon name={theme === 'light' ? 'moon' : 'sun'} size={17} />
            </button>
          </div>
        </header>

        {bannerMsg && <div className="floating-toast">{bannerMsg}</div>}

        <div className="content-scroll">
          <div className="page-header">
            <div>
              {activeSeriesName && (
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  style={{ marginBottom: 6, marginLeft: -8 }}
                  onClick={() => setActiveSeriesName('')}
                >
                  ← Quay lại {activeCollection ? activeCollection.name : 'Thư viện'}
                </button>
              )}
              <h2>{pageTitle}</h2>
              {activeCollection?.description && !activeSeriesName ? (
                <p className="page-subtitle">{activeCollection.description}</p>
              ) : (
                <p className="page-subtitle">
                  {displayedVideos.length} video
                  {canDragReorder ? ' • Kéo thả để đổi thứ tự phát' : ''}
                </p>
              )}
            </div>

            <div className="page-header-actions">
              {displayedVideos.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => playQueue(displayedVideos)}
                >
                  <Icon name="play" size={13} /> Phát tất cả
                </button>
              )}

              {activeCollection && (
                <button
                  type="button"
                  className={`btn btn-sm ${showColTagTools || collectionTags.length > 0 ? 'btn-rose' : 'btn-secondary'}`}
                  onClick={() => setShowColTagTools((v) => !v)}
                  title="Tag phụ riêng trong bộ sưu tập (ví dụ: Thành viên, Era...)"
                >
                  <Icon name="tag" size={14} /> Tag phụ ({collectionTags.length})
                </button>
              )}

              {(selectedCategoryId !== 'all' ||
                selectedTagId ||
                selectedColTagIds.length > 0 ||
                debouncedQuery ||
                resolution !== 'all') && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setSelectedCategoryId('all')
                    setSelectedTagId('')
                    setSelectedColTagIds([])
                    setActiveSeriesName('')
                    setSearchQuery('')
                    setResolution('all')
                  }}
                >
                  Xóa bộ lọc
                </button>
              )}
            </div>
          </div>

          {/* Primary Category Tab Bar (Auto-scoped inside Collections & Full in Global List) */}
          {!activeSeriesName && categories.length > 0 && (
            <nav className="category-tab-bar" aria-label="Lọc theo loại hình video">
              <div className="category-tabs-scroll">
                <button
                  type="button"
                  className={`cat-tab-pill ${selectedCategoryId === 'all' ? 'is-active' : ''}`}
                  onClick={() => setSelectedCategoryId('all')}
                >
                  <span>Tất cả</span>
                  <em>{scopeTotal}</em>
                </button>

                {visibleCategoryTabs.map((cat) => {
                  const count = categoryCounts[cat.id] || 0
                  const active = selectedCategoryId === cat.id
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      className={`cat-tab-pill ${active ? 'is-active' : ''} ${
                        count === 0 && !active ? 'is-empty' : ''
                      }`}
                      onClick={() => setSelectedCategoryId((cur) => (cur === cat.id ? 'all' : cat.id))}
                    >
                      <span className="col-dot" style={{ background: cat.color }} />
                      <span>{cat.name}</span>
                      <em>{count}</em>
                    </button>
                  )
                })}

                {!activeCollection && (
                  showAddCategory ? (
                    <form className="col-tag-inline-create" onSubmit={handleCreateCustomCategory}>
                      <input
                        type="text"
                        placeholder="Tên loại hình mới..."
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        autoFocus
                      />
                      <button type="submit" className="btn btn-primary btn-xs" disabled={!newCategoryName.trim()}>
                        Thêm
                      </button>
                      <button
                        type="button"
                        className="icon-btn-xs"
                        onClick={() => {
                          setShowAddCategory(false)
                          setNewCategoryName('')
                        }}
                      >
                        <Icon name="close" size={13} />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="cat-tab-add-btn"
                      onClick={() => setShowAddCategory(true)}
                      title="Thêm loại hình video tùy chỉnh"
                    >
                      <Icon name="plus" size={13} /> Loại hình
                    </button>
                  )
                )}
              </div>
            </nav>
          )}

          {/* Optional Lightweight Collection Sub-Tags Bar (Only shown when collection has tags or toggled open) */}
          {activeCollection && (collectionTags.length > 0 || showColTagTools) && !activeSeriesName && (
            <section className="col-tag-bar" aria-label="Tag phụ riêng trong bộ sưu tập">
              <div className="col-tag-bar-pills">
                <span className="muted-label" style={{ marginRight: 4 }}>
                  Tag phụ:
                </span>
                <button
                  type="button"
                  className={`col-tag-filter-pill ${selectedColTagIds.length === 0 ? 'is-active' : ''}`}
                  onClick={() => setSelectedColTagIds([])}
                >
                  Tất cả
                </button>

                {collectionTags.map((tag) => {
                  const active = selectedColTagIds.includes(tag.id)
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      className={`col-tag-filter-pill ${active ? 'is-active' : ''}`}
                      onClick={() => toggleColTagFilter(tag.id)}
                    >
                      <span className="col-dot" style={{ background: tag.color }} />
                      <span>{tag.name}</span>
                      <em>{tag.videoCount}</em>
                      <span
                        className="col-tag-del-x"
                        title="Xóa tag phụ này"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteCollectionTag(tag.id)
                        }}
                      >
                        ×
                      </span>
                    </button>
                  )
                })}
              </div>

              <div className="col-tag-bar-right">
                {selectedColTagIds.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-rose btn-xs"
                    onClick={() => setColTagMode((m) => (m === 'all' ? 'any' : 'all'))}
                  >
                    {colTagMode === 'all' ? 'Khớp tất cả (AND)' : 'Khớp bất kỳ (OR)'}
                  </button>
                )}

                <form className="col-tag-inline-create" onSubmit={handleCreateCollectionTag}>
                  <input
                    type="text"
                    placeholder="+ Tag phụ (vd: Taeyeon, Era)..."
                    value={newColTagName}
                    onChange={(e) => setNewColTagName(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-xs"
                    disabled={!newColTagName.trim()}
                  >
                    Tạo
                  </button>
                </form>
              </div>
            </section>
          )}

          {/* Batch Selection Bar */}
          {selectionMode && (
            <div className="batch-bar">
              <div className="batch-bar-left">
                <strong>Đã chọn {selectedVideoIds.length} video</strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() =>
                    setSelectedVideoIds(
                      selectedVideoIds.length === displayedVideos.length
                        ? []
                        : displayedVideos.map((v) => v.id),
                    )
                  }
                >
                  {selectedVideoIds.length === displayedVideos.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                </button>
              </div>

              <div className="batch-bar-right">
                <select
                  className="toolbar-select"
                  value={batchCategoryId}
                  onChange={(e) => setBatchCategoryId(e.target.value)}
                >
                  <option value="">Đổi loại hình...</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  className="toolbar-select"
                  style={{ width: 155 }}
                  placeholder="Gán tên Series..."
                  value={batchSeriesName}
                  onChange={(e) => setBatchSeriesName(e.target.value)}
                />

                <button
                  type="button"
                  className="btn btn-rose btn-sm"
                  disabled={
                    selectedVideoIds.length === 0 || (!batchCategoryId && !batchSeriesName.trim())
                  }
                  onClick={handleBatchUpdateMeta}
                >
                  Áp dụng
                </button>

                <select
                  className="toolbar-select"
                  value={batchTargetColId}
                  onChange={(e) => setBatchTargetColId(e.target.value)}
                >
                  <option value="">Thêm vào bộ sưu tập...</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!batchTargetColId || selectedVideoIds.length === 0}
                  onClick={handleBatchAddToCollection}
                >
                  <Icon name="folderPlus" size={14} /> Thêm
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={selectedVideoIds.length === 0}
                  onClick={handleBatchDelete}
                >
                  <Icon name="trash" size={14} /> Xóa
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setSelectionMode(false)
                    setSelectedVideoIds([])
                  }}
                >
                  Đóng
                </button>
              </div>
            </div>
          )}

          {serverError && (
            <div className="alert-error" style={{ marginBottom: 20 }}>
              {serverError}. Hãy chạy máy chủ bằng lệnh <code>npm run dev</code> hoặc <code>npm run server</code>.
            </div>
          )}

          {videos.some((v) => v.fileMissing) && (
            <div
              className="alert-error"
              style={{
                marginBottom: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <span>
                Có <strong>{videos.filter((v) => v.fileMissing).length}</strong> video bị thiếu tệp gốc trên ổ đĩa (do đó không thể tạo ảnh bìa). Bạn có thể dọn các mục bị thiếu rồi nhập lại hoặc quét thư mục.
              </span>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={async () => {
                  const res = await api.cleanupMissingVideos()
                  await refreshAll()
                  notify(`Đã dọn ${res.removed} mục thiếu tệp`)
                }}
              >
                Dọn các mục thiếu tệp
              </button>
            </div>
          )}

          {loading ? (
            <div className="video-grid">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton-card">
                  <div className="skeleton-thumb" />
                  <div className="skeleton-line" />
                  <div className="skeleton-line short" />
                </div>
              ))}
            </div>
          ) : displayedVideos.length === 0 ? (
            <section className="empty-vault">
              <div className="empty-vault-icon">
                <Icon name="film" size={34} />
              </div>
              <h3>
                {debouncedQuery ||
                selectedCategoryId !== 'all' ||
                selectedTagId ||
                selectedColTagIds.length > 0 ||
                selectedCollectionId ||
                resolution !== 'all'
                  ? 'Không có video nào khớp bộ lọc hiện tại'
                  : 'Kho Chronotheca của bạn đang trống'}
              </h3>
              <p>
                Kéo thả tệp video vào cửa sổ này, quét trực tiếp thư mục trên máy tính hoặc tạo nhanh một thước phim mẫu để trải nghiệm.
              </p>
              <div className="empty-vault-actions">
                <button type="button" className="btn btn-primary" onClick={() => setShowUpload(true)}>
                  <Icon name="upload" size={16} /> Tải video lên
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowFolderScanner(true)}
                >
                  <Icon name="folder" size={16} /> Quét thư mục cục bộ
                </button>
                <button
                  type="button"
                  className="btn btn-rose"
                  onClick={handleGenerateSample}
                  disabled={generatingSample}
                >
                  <Icon name="sparkles" size={16} />
                  {generatingSample ? 'Đang tạo...' : 'Tạo video mẫu ngay'}
                </button>
              </div>
            </section>
          ) : view === 'timeline' ? (
            <div className="timeline-stack">
              {timelineGroups.map((group) => (
                <section key={group.key} className="timeline-group">
                  <header className="timeline-group-header">
                    <span className="timeline-dot" />
                    <h3>{group.label}</h3>
                    <span className="timeline-meta">
                      {group.videos.length} video • {formatTotalDuration(group.totalDuration)}
                    </span>
                  </header>
                  <div className={layout === 'list' ? 'video-list' : 'video-grid'}>
                    {group.videos.map(renderVideoCard)}
                  </div>
                </section>
              ))}
            </div>
          ) : !activeCollection && !activeSeriesName && groupBy === 'collection' ? (
            <div className="grouped-sections">
              {collectionGroups.map((group) => (
                <section key={group.key} className="grouped-section">
                  <header className="grouped-section-head">
                    <div className="grouped-section-title">
                      <span className="col-dot" style={{ background: group.color }} />
                      <h3>{group.label}</h3>
                      <span className="timeline-meta">
                        {group.videos.length} video • {formatTotalDuration(group.totalDuration)}
                      </span>
                    </div>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        onClick={() => playQueue(group.videos)}
                      >
                        <Icon name="play" size={12} /> Phát cụm này
                      </button>
                      {group.collectionId && (
                        <button
                          type="button"
                          className="btn btn-rose btn-xs"
                          onClick={() => openCollection(group.collectionId)}
                        >
                          Mở bộ sưu tập →
                        </button>
                      )}
                    </div>
                  </header>
                  {renderItemsGrid(group.videos)}
                </section>
              ))}
            </div>
          ) : !activeCollection && !activeSeriesName && groupBy === 'category' ? (
            <div className="grouped-sections">
              {categoryGroups.map((group) => (
                <section key={group.key} className="grouped-section">
                  <header className="grouped-section-head">
                    <div className="grouped-section-title">
                      <span className="col-dot" style={{ background: group.color }} />
                      <h3>{group.label}</h3>
                      <span className="timeline-meta">
                        {group.videos.length} video • {formatTotalDuration(group.totalDuration)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => playQueue(group.videos)}
                    >
                      <Icon name="play" size={12} /> Phát tất cả {group.label}
                    </button>
                  </header>
                  {renderItemsGrid(group.videos)}
                </section>
              ))}
            </div>
          ) : (
            renderItemsGrid(displayedVideos)
          )}
        </div>
      </main>

      {showUpload && (
        <UploadModal
          activeCollection={activeCollection}
          onClose={() => setShowUpload(false)}
          onCompleted={() => {
            refreshAll()
            notify('Thư viện đã được cập nhật')
          }}
        />
      )}

      {quickEditVideo && (
        <QuickEditModal
          video={quickEditVideo}
          categories={categories}
          onClose={() => setQuickEditVideo(null)}
          onCategoriesUpdated={(nextCats) => setCategories(nextCats)}
          onSaved={(updated, msg) => {
            setVideos((prev) =>
              prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
            )
            loadVideos({ silent: true })
            if (msg) notify(msg)
          }}
        />
      )}

      {showFolderScanner && (
        <FolderScannerModal
          onClose={() => setShowFolderScanner(false)}
          onScanned={() => refreshAll()}
        />
      )}

      {showCollectionModal && (
        <CollectionModal
          onClose={() => setShowCollectionModal(false)}
          onCreated={() => {
            loadTaxonomy()
            notify('Đã tạo bộ sưu tập mới')
          }}
        />
      )}

      {miniSession && !activeVideoId && (
        <MiniPlayer
          session={miniSession}
          onExpand={(id) => {
            setMiniSession(null)
            setActiveVideoId(id)
          }}
          onClose={() => setMiniSession(null)}
          onProgressSaved={() => loadVideos()}
        />
      )}

      {activeVideoId && (
        <VideoPlayerModal
          key={activeVideoId}
          videoId={activeVideoId}
          queue={customPlayQueue || displayedVideos}
          categories={categories}
          collections={collections}
          activeCollection={activeCollection}
          activeCollectionTags={collectionTags}
          onSelectVideo={(id) => setActiveVideoId(id)}
          onMinimize={(session) => {
            setActiveVideoId(null)
            setMiniSession(session)
          }}
          onClose={() => {
            setActiveVideoId(null)
            setCustomPlayQueue(null)
          }}
          onVideoChanged={() => {
            loadVideos()
            loadTaxonomy()
          }}
          onCategoriesUpdated={(nextCats) => setCategories(nextCats)}
          onCollectionTagsChanged={(nextTags) => setCollectionTags(nextTags)}
          onVideoDeleted={() => {
            setActiveVideoId(null)
            refreshAll()
            notify('Đã xóa video khỏi thư viện')
          }}
        />
      )}
    </div>
  )
}
