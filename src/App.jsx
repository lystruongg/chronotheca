import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api/client'
import { BatchActionBar } from './components/BatchActionBar'
import { BatchRenameModal } from './components/BatchRenameModal'
import { CategoryPickerPopover } from './components/CategoryPickerPopover'
import { ChronothecaLogo } from './components/ChronothecaLogo'
import { CollectionHeroBanner, CollectionMiniCollage } from './components/CollectionHeroBanner'
import { CollectionModal } from './components/CollectionModal'
import { CommandPaletteModal } from './components/CommandPaletteModal'
import { DeleteVideoModal } from './components/DeleteVideoModal'
import { DuplicatesModal } from './components/DuplicatesModal'
import { FilterPopover } from './components/FilterPopover'
import { FolderScannerModal } from './components/FolderScannerModal'
import { Icon } from './components/Icons'
import { MiniPlayer } from './components/MiniPlayer'
import { MobileConnectModal } from './components/MobileConnectModal'
import { MoveToCollectionModal } from './components/MoveToCollectionModal'
import { PhoneAlbumModal } from './components/PhoneAlbumModal'
import { QuickEditModal } from './components/QuickEditModal'
import { SeriesStackCard } from './components/SeriesStackCard'
import { ShortcutsModal } from './components/ShortcutsModal'
import { TransferToDriveModal } from './components/TransferToDriveModal'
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
import { computeBrowserHeadHash, extractVideoAssets } from './utils/videoAnalyzer'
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
  const lastSelectedIdRef = useRef('')

  const [theme, setTheme] = useState(() => localStorage.getItem('chronotheca-theme') || 'light')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem('chronotheca-sidebar-collapsed') === '1',
  )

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
  const [showCategoryPicker, setShowCategoryPicker] = useState(false)

  const [collectionTags, setCollectionTags] = useState([])
  const [selectedColTagIds, setSelectedColTagIds] = useState([])
  const [colTagMode, setColTagMode] = useState('all')
  const [newColTagName, setNewColTagName] = useState('')
  const [showColTagTools, setShowColTagTools] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [resolution, setResolution] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [watchStatus, setWatchStatus] = useState('all')
  const [durationFilter, setDurationFilter] = useState('all')
  const [includeOffline, setIncludeOffline] = useState(false)
  const [sort, setSort] = useState('recorded_desc')
  const [layout, setLayout] = useState('grid')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Batch multi-select & drag reorder
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedVideoIds, setSelectedVideoIds] = useState([])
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
  const [watcherCount, setWatcherCount] = useState(0)
  const [phoneDeleteQueueCount, setPhoneDeleteQueueCount] = useState(0)
  const [phoneAlbumQueueCount, setPhoneAlbumQueueCount] = useState(0)
  const [phoneAlbumVideos, setPhoneAlbumVideos] = useState(null)
  const [transferDriveState, setTransferDriveState] = useState(null) // { videos, onBeforeTransfer }
  const [mobileConnectTab, setMobileConnectTab] = useState('')
  const [loading, setLoading] = useState(true)
  const [serverError, setServerError] = useState('')

  const [activeVideoId, setActiveVideoId] = useState(null)
  const [quickEditVideo, setQuickEditVideo] = useState(null)
  const [batchDeleteVideos, setBatchDeleteVideos] = useState(null)
  const [batchRenameVideos, setBatchRenameVideos] = useState(null)
  const [moveVideosList, setMoveVideosList] = useState(null)
  const [showFilterPopover, setShowFilterPopover] = useState(false)
  const [rescanningFolders, setRescanningFolders] = useState(false)
  const [pickingFiles, setPickingFiles] = useState(false)
  const [customPlayQueue, setCustomPlayQueue] = useState(null)
  const [miniSession, setMiniSession] = useState(null)
  const [showUpload, setShowUpload] = useState(false)
  const [showFolderScanner, setShowFolderScanner] = useState(false)
  const [showCollectionModal, setShowCollectionModal] = useState(false)
  const [editingCollection, setEditingCollection] = useState(null)
  const [showDuplicatesModal, setShowDuplicatesModal] = useState(false)
  const [showMobileConnect, setShowMobileConnect] = useState(false)
  const [showCommandPalette, setShowCommandPalette] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [focusedVideoId, setFocusedVideoId] = useState('')
  const [forceColPopoverVideoId, setForceColPopoverVideoId] = useState('')
  const [generatingSample, setGeneratingSample] = useState(false)
  const [windowDragging, setWindowDragging] = useState(false)
  const [bannerMsg, setBannerMsg] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('chronotheca-theme', theme)
  }, [theme])

  useEffect(() => {
    localStorage.setItem('chronotheca-sidebar-collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  const notify = useCallback((msg) => {
    setBannerMsg(msg)
    setTimeout(() => setBannerMsg((cur) => (cur === msg ? '' : cur)), 3200)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 200)
    return () => clearTimeout(t)
  }, [searchQuery])

  // Global Command Palette toggle (Ctrl+K / Cmd+K works anywhere except inside Cinema Player)
  useEffect(() => {
    const onCmdK = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (activeVideoId) return
        e.preventDefault()
        setShowCommandPalette((v) => !v)
      }
    }
    window.addEventListener('keydown', onCmdK)
    return () => window.removeEventListener('keydown', onCmdK)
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
      if (typeof healthRes.watcherCount === 'number') setWatcherCount(healthRes.watcherCount)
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
      status: statusFilter,
      watchStatus,
      durationFilter,
      includeOffline: includeOffline ? '1' : '',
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
    statusFilter,
    watchStatus,
    durationFilter,
    includeOffline,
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
        if (typeof healthRes.watcherCount === 'number') setWatcherCount(healthRes.watcherCount)
        if (typeof healthRes.phoneDeleteQueueCount === 'number') {
          setPhoneDeleteQueueCount(healthRes.phoneDeleteQueueCount)
        }
        if (typeof healthRes.phoneAlbumQueueCount === 'number') {
          setPhoneAlbumQueueCount(healthRes.phoneAlbumQueueCount)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Subscribe to Server-Sent Events (SSE) for real-time Live Folder Watcher updates
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    const es = new EventSource('/api/events')
    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data)
        if (msg.type === 'connected' && typeof msg.watcherCount === 'number') {
          setWatcherCount(msg.watcherCount)
        } else if (msg.type === 'video-added') {
          refreshAll({ silent: true })
          notify(
            msg.folderName
              ? `Tự động thêm video mới từ "${msg.folderName}": ${msg.title}`
              : `Tự động thêm video mới: ${msg.title}`,
          )
        } else if (msg.type === 'video-renamed') {
          refreshAll({ silent: true })
          notify(`Phát hiện đổi tên trên máy: "${msg.oldTitle}" → "${msg.newTitle}"`)
        } else if (msg.type === 'volume-offline') {
          refreshAll({ silent: true })
          notify(
            `Đã rút USB "${msg.label || msg.driveLetter}": tạm ẩn ${msg.videoCount || 0} video (dữ liệu được bảo toàn)`,
          )
        } else if (msg.type === 'volume-online') {
          refreshAll({ silent: true })
          const extraNew = msg.addedCount > 0 ? ` • thêm ${msg.addedCount} video mới` : ''
          const remapped =
            msg.remappedCount > 0 && msg.oldDriveLetter
              ? ` (tự cập nhật từ ${msg.oldDriveLetter})`
              : ''
          notify(
            `Đã kết nối lại USB "${msg.label || msg.driveLetter}" (${msg.driveLetter}): khôi phục ${msg.restoredCount || 0} video${extraNew}${remapped}`,
          )
        } else if (msg.type === 'video-updated' || msg.type === 'video-deleted') {
          refreshAll({ silent: true })
          api
            .getPhoneDeleteQueue()
            .then((q) => setPhoneDeleteQueueCount(q.count || 0))
            .catch(() => {})
        } else if (msg.type === 'phone-delete-queue-updated') {
          api
            .getPhoneDeleteQueue()
            .then((q) => setPhoneDeleteQueueCount(q.count || 0))
            .catch(() => {})
        } else if (msg.type === 'phone-album-queue-updated') {
          api
            .getPhoneAlbumQueue()
            .then((q) => setPhoneAlbumQueueCount(q.count || 0))
            .catch(() => {})
        } else if (msg.type === 'video-missing') {
          refreshAll({ silent: true })
        }
      } catch {
        // Ignore malformed SSE packets
      }
    }
    return () => es.close()
  }, [notify, refreshAll])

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
        !v.isVolumeOffline &&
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

  const clearSelection = useCallback(() => {
    setSelectedVideoIds([])
    setSelectionMode(false)
    lastSelectedIdRef.current = ''
  }, [])

  const openCollection = (colId) => {
    clearSelection()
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
    clearSelection()
    setView(navId)
    setSelectedCollectionId('')
    setSelectedTagId('')
    setSelectedColTagIds([])
    setActiveSeriesName('')
    setCollectionTags([])
    if (sort === 'collection_order') setSort('recorded_desc')
    setSidebarOpen(false)
  }

  const handleToggleFavorite = useCallback(
    async (video) => {
      const { video: updated } = await api.updateVideo(video.id, {
        isFavorite: !video.isFavorite,
      })
      setVideos((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
      loadVideos()
    },
    [loadVideos],
  )

  const handleToggleWatchLater = useCallback(
    async (video) => {
      const { video: updated } = await api.updateVideo(video.id, {
        watchLater: !video.watchLater,
      })
      setVideos((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
      loadVideos()
    },
    [loadVideos],
  )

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

  const handleCreateCustomCategory = async ({ name, color }) => {
    const clean = (name || '').trim()
    if (!clean) return
    const nextColor = color || TAG_PASTELS[categories.length % TAG_PASTELS.length]
    const res = await api.createCategory({ name: clean, shortLabel: clean, color: nextColor })
    setCategories(res.categories || [])
    notify(`Đã thêm loại hình "${clean}"`)
  }

  const handleDeleteCustomCategory = async (cat) => {
    if (!cat || cat.isBuiltin) return
    const res = await api.deleteCategory(cat.id)
    setCategories(res.categories || [])
    if (selectedCategoryId === cat.id) {
      setSelectedCategoryId('all')
    }
    await loadVideos({ silent: true })
    notify(`Đã xóa loại hình "${cat.name}" (video liên quan chuyển về Khác)`)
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

  const displayedVideos = useMemo(() => {
    if (!activeSeriesName) return videos
    const target = activeSeriesName.toLowerCase()
    return videos.filter((v) => (v.seriesName || '').trim().toLowerCase() === target)
  }, [videos, activeSeriesName])

  // Always intersect selection with currently visible videos so hidden items can never be acted on
  const effectiveSelectedIds = useMemo(() => {
    if (selectedVideoIds.length === 0) return []
    const visibleSet = new Set(displayedVideos.map((v) => v.id))
    return selectedVideoIds.filter((id) => visibleSet.has(id))
  }, [selectedVideoIds, displayedVideos])

  const handleToggleSelectVideo = (vid, isShift = false) => {
    setSelectionMode(true)
    if (isShift && lastSelectedIdRef.current && lastSelectedIdRef.current !== vid) {
      const order = displayedVideos.map((v) => v.id)
      const from = order.indexOf(lastSelectedIdRef.current)
      const to = order.indexOf(vid)
      if (from !== -1 && to !== -1) {
        const [start, end] = from < to ? [from, to] : [to, from]
        const rangeIds = order.slice(start, end + 1)
        setSelectedVideoIds((prev) => Array.from(new Set([...prev, ...rangeIds])))
        lastSelectedIdRef.current = vid
        return
      }
    }

    setSelectedVideoIds((prev) => {
      const next = prev.includes(vid) ? prev.filter((id) => id !== vid) : [...prev, vid]
      if (next.length === 0) setSelectionMode(false)
      return next
    })
    lastSelectedIdRef.current = vid
  }

  const handleToggleSelectSeries = (seriesIds) => {
    setSelectionMode(true)
    setSelectedVideoIds((prev) => {
      const allAlready = seriesIds.every((id) => prev.includes(id))
      const next = allAlready
        ? prev.filter((id) => !seriesIds.includes(id))
        : Array.from(new Set([...prev, ...seriesIds]))
      if (next.length === 0) setSelectionMode(false)
      return next
    })
  }

  const handleBatchDelete = () => {
    if (effectiveSelectedIds.length === 0) return
    const selectedSet = new Set(effectiveSelectedIds)
    const list = displayedVideos.filter((v) => selectedSet.has(v.id))
    if (list.length > 0) {
      if (miniSession && selectedSet.has(miniSession.video.id)) {
        setMiniSession(null)
      }
      setBatchDeleteVideos(list)
    }
  }

  const handleBatchRename = () => {
    if (effectiveSelectedIds.length === 0) return
    const selectedSet = new Set(effectiveSelectedIds)
    const list = displayedVideos.filter((v) => selectedSet.has(v.id))
    if (list.length > 0) {
      if (miniSession && selectedSet.has(miniSession.video.id)) {
        setMiniSession(null)
      }
      setBatchRenameVideos(list)
    }
  }

  const handleBatchMove = () => {
    if (effectiveSelectedIds.length === 0) return
    const selectedSet = new Set(effectiveSelectedIds)
    const list = displayedVideos.filter((v) => selectedSet.has(v.id))
    if (list.length > 0) {
      if (miniSession && selectedSet.has(miniSession.video.id)) {
        setMiniSession(null)
      }
      setMoveVideosList(list)
    }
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

  const isRemoteClient =
    typeof window !== 'undefined' &&
    !['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)

  const handlePickNativeFiles = async () => {
    // On iPhone / Android / remote LAN browser, open Mobile Wi-Fi Upload instead of Windows PowerShell picker!
    if (isRemoteClient) {
      setShowUpload(true)
      return
    }
    if (pickingFiles) return
    setPickingFiles(true)
    try {
      const targetCol = collections.find((c) => c.id === selectedCollectionId) || null
      const res = await api.pickNativeVideoFiles({
        collectionId: targetCol?.id || '',
      })
      if (res.cancelled) return
      await refreshAll()
      const total = (res.added || 0) + (res.upgraded || 0)
      if (total > 0) {
        notify(
          targetCol
            ? `Đã liên kết trực tiếp ${total} video vào "${targetCol.name}" (không sao chép)`
            : `Đã liên kết trực tiếp ${total} video từ máy (không sao chép)`,
        )
      } else if (res.skipped > 0) {
        notify(
          targetCol
            ? `Các video đã có sẵn — đã gắn vào "${targetCol.name}"`
            : 'Các video này đã có trong thư viện',
        )
      }
    } catch (err) {
      notify(err.message || 'Không thể mở hộp thoại chọn video')
    } finally {
      setPickingFiles(false)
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
    notify(`Đang định vị ${files.length} tệp gốc trên máy tính...`)
    let linkedCount = 0
    let unmatchedNames = []
    for (const file of files) {
      try {
        const headHash = await computeBrowserHeadHash(file)
        const resolved = await api.resolveLocalVideo({
          filename: file.name,
          fileSize: file.size,
          headHash,
          collectionId: targetCol?.id || '',
        })
        if (resolved.resolved && resolved.video) {
          linkedCount += 1
          if (!resolved.duplicate) {
            const assets = await extractVideoAssets(file).catch(() => null)
            if (assets) await api.saveAssets(resolved.video.id, assets).catch(() => {})
          }
        } else {
          unmatchedNames.push(file.name)
        }
      } catch {
        unmatchedNames.push(file.name)
      }
    }
    if (linkedCount > 0) await refreshAll()
    if (unmatchedNames.length > 0) {
      notify(
        `Không tự tìm thấy đường dẫn gốc của ${unmatchedNames.length} tệp ngoài Downloads/Videos — hãy bấm "Chọn video từ máy" để liên kết không sao chép`,
      )
      setShowUpload(true)
    } else if (linkedCount > 0) {
      notify(
        targetCol
          ? `Đã liên kết trực tiếp ${linkedCount} video vào "${targetCol.name}" (không sao chép)`
          : `Đã liên kết trực tiếp ${linkedCount} video từ máy (không sao chép)`,
      )
    }
  }

  // Rich List-Level Keyboard Navigation & Quick Curation Shortcuts
  // J/K/Arrows navigate cards, Enter plays, E edits, C assigns collection, F favorite, W watch later, Del deletes, ? help, [ sidebar
  useEffect(() => {
    const focusVideoByIndex = (nextIdx) => {
      if (displayedVideos.length === 0) return
      const clamped = (nextIdx + displayedVideos.length) % displayedVideos.length
      const nextVid = displayedVideos[clamped]
      setFocusedVideoId(nextVid.id)
      setForceColPopoverVideoId('')
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-video-id="${CSS.escape(nextVid.id)}"]`)
        el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      })
    }

    const onGlobalKeys = (e) => {
      if (
        activeVideoId ||
        quickEditVideo ||
        batchDeleteVideos ||
        batchRenameVideos ||
        moveVideosList ||
        showUpload ||
        showFolderScanner ||
        showCollectionModal ||
        editingCollection ||
        showDuplicatesModal ||
        showMobileConnect ||
        showCommandPalette ||
        showShortcuts ||
        showMobileConnect ||
        phoneAlbumVideos ||
        transferDriveState
      ) {
        return
      }
      const tag = e.target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return
      }

      const key = e.key
      const lower = key.toLowerCase()

      if ((e.ctrlKey || e.metaKey) && lower === 'a') {
        if (displayedVideos.length > 0) {
          e.preventDefault()
          setSelectionMode(true)
          setSelectedVideoIds(displayedVideos.map((v) => v.id))
        }
        return
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return

      if (key === '/') {
        e.preventDefault()
        searchInputRef.current?.focus()
        return
      }
      if (key === '?') {
        e.preventDefault()
        setShowShortcuts(true)
        return
      }
      if (key === '[') {
        e.preventDefault()
        setSidebarCollapsed((v) => !v)
        return
      }
      if (key === 'Escape') {
        if (forceColPopoverVideoId) {
          setForceColPopoverVideoId('')
        } else if (selectionMode || selectedVideoIds.length > 0) {
          clearSelection()
        } else if (focusedVideoId) {
          setFocusedVideoId('')
        }
        return
      }

      if (displayedVideos.length === 0) return

      const currentIdx = displayedVideos.findIndex((v) => v.id === focusedVideoId)
      const targetVideo =
        (currentIdx >= 0 ? displayedVideos[currentIdx] : null) ||
        (effectiveSelectedIds.length === 1
          ? displayedVideos.find((v) => v.id === effectiveSelectedIds[0])
          : null)

      if (lower === 'j' || key === 'ArrowRight' || key === 'ArrowDown') {
        e.preventDefault()
        focusVideoByIndex(currentIdx < 0 ? 0 : currentIdx + 1)
        return
      }
      if (lower === 'k' || key === 'ArrowLeft' || key === 'ArrowUp') {
        e.preventDefault()
        focusVideoByIndex(currentIdx < 0 ? displayedVideos.length - 1 : currentIdx - 1)
        return
      }

      if (!targetVideo) return

      if (key === 'Enter') {
        e.preventDefault()
        setMiniSession(null)
        setCustomPlayQueue(null)
        setActiveVideoId(targetVideo.id)
      } else if (lower === 'e') {
        e.preventDefault()
        if (miniSession?.video?.id === targetVideo.id) setMiniSession(null)
        setQuickEditVideo(targetVideo)
      } else if (lower === 'c') {
        e.preventDefault()
        setForceColPopoverVideoId((cur) => (cur === targetVideo.id ? '' : targetVideo.id))
        requestAnimationFrame(() => {
          const el = document.querySelector(`[data-video-id="${CSS.escape(targetVideo.id)}"]`)
          el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        })
      } else if (lower === 'a') {
        e.preventDefault()
        setPhoneAlbumVideos([targetVideo])
      } else if (lower === 'f') {
        e.preventDefault()
        handleToggleFavorite(targetVideo)
        notify(
          targetVideo.isFavorite
            ? `Đã bỏ yêu thích "${targetVideo.title}"`
            : `Đã thêm "${targetVideo.title}" vào Yêu thích`,
        )
      } else if (lower === 'w') {
        e.preventDefault()
        handleToggleWatchLater(targetVideo)
        notify(
          targetVideo.watchLater
            ? `Đã bỏ "${targetVideo.title}" khỏi Xem sau`
            : `Đã lưu "${targetVideo.title}" vào Xem sau`,
        )
      } else if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault()
        if (effectiveSelectedIds.length > 0) {
          const selectedSet = new Set(effectiveSelectedIds)
          const list = displayedVideos.filter((v) => selectedSet.has(v.id))
          if (list.length > 0) {
            if (miniSession && selectedSet.has(miniSession.video.id)) setMiniSession(null)
            setBatchDeleteVideos(list)
          }
        } else {
          if (miniSession?.video?.id === targetVideo.id) setMiniSession(null)
          setBatchDeleteVideos([targetVideo])
        }
      }
    }
    window.addEventListener('keydown', onGlobalKeys)
    return () => window.removeEventListener('keydown', onGlobalKeys)
  }, [
    activeVideoId,
    batchDeleteVideos,
    batchRenameVideos,
    clearSelection,
    displayedVideos,
    editingCollection,
    effectiveSelectedIds,
    focusedVideoId,
    forceColPopoverVideoId,
    handleToggleFavorite,
    handleToggleWatchLater,
    miniSession,
    moveVideosList,
    notify,
    phoneAlbumVideos,
    quickEditVideo,
    transferDriveState,
    selectedVideoIds.length,
    selectionMode,
    showCollectionModal,
    showCommandPalette,
    showDuplicatesModal,
    showMobileConnect,
    showFolderScanner,
    showShortcuts,
    showUpload,
  ])

  const timelineGroups = useMemo(() => groupVideosByTimeline(displayedVideos), [displayedVideos])
  const collectionGroups = useMemo(() => groupVideosByCollection(displayedVideos), [displayedVideos])
  const categoryGroups = useMemo(
    () => groupVideosByCategory(displayedVideos, categories),
    [displayedVideos, categories],
  )

  const activeCollection = collections.find((c) => c.id === selectedCollectionId) || null
  const activeTag = tags.find((t) => t.id === selectedTagId)

  // Keep the primary Category Bar always sleek (1 single row even with 100+ categories):
  // Show top 6 populated categories sorted by count (putting 'other' last), always keeping the selected category visible.
  const MAX_QUICK_CATS = 6
  const quickCategoryTabs = useMemo(() => {
    const populated = categories
      .filter((c) => (categoryCounts[c.id] || 0) > 0)
      .sort((a, b) => {
        if (a.id === 'other' && b.id !== 'other') return 1
        if (b.id === 'other' && a.id !== 'other') return -1
        const diff = (categoryCounts[b.id] || 0) - (categoryCounts[a.id] || 0)
        if (diff !== 0) return diff
        return a.name.localeCompare(b.name, 'vi')
      })

    const top = populated.slice(0, MAX_QUICK_CATS)
    if (selectedCategoryId !== 'all' && !top.some((c) => c.id === selectedCategoryId)) {
      const selectedCat = categories.find((c) => c.id === selectedCategoryId)
      if (selectedCat) {
        return [selectedCat, ...top.slice(0, MAX_QUICK_CATS - 1)]
      }
    }
    return top
  }, [categories, categoryCounts, selectedCategoryId])

  const hiddenCategoryCount = Math.max(0, categories.length - quickCategoryTabs.length)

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
      activeTagId={selectedTagId}
      selectedColTagIds={selectedColTagIds}
      selectionMode={selectionMode}
      isSelected={selectedVideoIds.includes(video.id)}
      isFocused={focusedVideoId === video.id}
      forceOpenCollection={forceColPopoverVideoId === video.id}
      draggable={canDragReorder}
      isDragOver={dragOverVideoId === video.id}
      onToggleSelect={handleToggleSelectVideo}
      onFocusCard={(vid) => setFocusedVideoId(vid)}
      onCloseForceCollection={() => setForceColPopoverVideoId('')}
      onClickTag={(tagId) => {
        clearSelection()
        setSelectedCollectionId('')
        setSelectedColTagIds([])
        setActiveSeriesName('')
        setSelectedTagId((cur) => (cur === tagId ? '' : tagId))
      }}
      onClickCollectionTag={toggleColTagFilter}
      onOpenSeries={(seriesName) => {
        clearSelection()
        setActiveSeriesName(seriesName)
      }}
      onInlineRenamed={(updated, msg) => {
        if (updated) {
          setVideos((prev) =>
            prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
          )
          loadVideos({ silent: true })
        }
        if (msg) notify(msg)
      }}
      onOpen={(v) => {
        if (v.isVolumeOffline) {
          notify(
            `USB "${v.volumeLabel || v.volumeDriveLetter || 'rời'}" đang rút — hãy cắm lại để phát "${v.title}"`,
          )
          return
        }
        setMiniSession(null)
        setCustomPlayQueue(null)
        setActiveVideoId(v.id)
      }}
      onQuickEdit={(v) => {
        if (miniSession?.video?.id === v.id) setMiniSession(null)
        setQuickEditVideo(v)
      }}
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
      onRequestMoveVideo={(vidObj) => {
        if (miniSession?.video?.id === vidObj.id) setMiniSession(null)
        setMoveVideosList([vidObj])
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
    const shouldStack = stackSeries && !activeSeriesName
    const items = shouldStack ? buildSeriesStacks(list) : list.map((v) => ({ type: 'video', key: v.id, video: v }))

    return (
      <div className={layout === 'list' ? 'video-list' : 'video-grid'}>
        {layout === 'list' && items.length > 0 && (
          <div className="video-list-header" aria-hidden="true">
            <span />
            <span />
            <span>Video</span>
            <span>Loại hình</span>
            <span className="is-center">Chất lượng</span>
            <span className="is-right">Ngày ghi</span>
            <span className="is-right">Dung lượng</span>
            <span className="is-right">Thao tác</span>
          </div>
        )}
        {items.map((entry) =>
          entry.type === 'series' ? (
            <SeriesStackCard
              key={entry.key}
              stack={entry}
              layout={layout}
              selectionMode={selectionMode}
              selectedIds={selectedVideoIds}
              onToggleSelectSeries={handleToggleSelectSeries}
              onOpenSeries={(stack) => {
                clearSelection()
                setActiveSeriesName(stack.seriesName)
              }}
              onPlayAll={(seriesVideos) => playQueue(seriesVideos)}
            />
          ) : (
            renderVideoCard(entry.video)
          ),
        )}
      </div>
    )
  }

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (watchStatus !== 'all' ? 1 : 0) +
    (durationFilter !== 'all' ? 1 : 0) +
    (resolution !== 'all' ? 1 : 0) +
    (groupBy !== 'none' ? 1 : 0)

  const STATUS_LABELS = {
    needs_attention: 'Cần chỉnh sửa',
    uncategorized: 'Chưa chọn loại',
    untagged: 'Chưa gắn tag',
    no_collection: 'Chưa vào bộ sưu tập',
    unsynced: 'Chưa lưu tệp gốc',
    no_series: 'Chưa có Series',
    from_iphone: 'Từ iPhone Photos',
  }
  const WATCH_LABELS = {
    unwatched: 'Chưa xem',
    in_progress: 'Đang xem dở',
    completed: 'Đã xem xong',
  }
  const DURATION_LABELS = {
    short: 'Ngắn (< 5p)',
    medium: 'Vừa (5–30p)',
    long: 'Dài (> 30p)',
  }

  return (
    <div
      className={`app-shell ${sidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}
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
      <aside className={`sidebar ${sidebarOpen ? 'is-open' : ''} ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
        <div className="brand-header">
          <div
            className="brand-mark"
            title={sidebarCollapsed ? 'Mở rộng Sidebar ([)' : 'Chronotheca'}
            onClick={() => {
              if (sidebarCollapsed) setSidebarCollapsed(false)
            }}
            style={sidebarCollapsed ? { cursor: 'pointer' } : undefined}
          >
            <ChronothecaLogo size={sidebarCollapsed ? 34 : 38} />
            <div className="brand-text">
              <h1>CHRONOTHECA</h1>
              <span>Kho lưu trữ &amp; chiếu video</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn desktop-only sidebar-collapse-btn"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={sidebarCollapsed ? 'Mở rộng Sidebar ([)' : 'Thu gọn Sidebar ([)'}
          >
            <Icon name="panelLeft" size={16} />
          </button>
          <button
            type="button"
            className="icon-btn mobile-only"
            onClick={() => setSidebarOpen(false)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="sidebar-cta">
          <button
            type="button"
            className="btn btn-primary full-width"
            onClick={handlePickNativeFiles}
            disabled={pickingFiles}
            title={
              isRemoteClient
                ? 'Tải clip từ điện thoại lên kho Chronotheca qua Wi-Fi'
                : 'Chọn video trực tiếp từ Downloads hoặc bất kỳ đâu trên máy (liên kết trực tiếp, không sao chép)'
            }
          >
            <Icon name={isRemoteClient ? 'upload' : 'folderOpen'} size={16} />
            <span className="sidebar-label">
              {isRemoteClient
                ? 'Tải clip lên kho'
                : pickingFiles
                  ? 'Đang mở hộp thoại...'
                  : 'Nhập video từ máy'}
            </span>
          </button>
          {!isRemoteClient && (
            <div className="sidebar-cta-row">
              <button
                type="button"
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={() => setShowFolderScanner(true)}
                title="Quét và liên kết nguyên thư mục video trên máy"
              >
                <Icon name="folder" size={16} />
                <span className="sidebar-label">Quét thư mục</span>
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
          )}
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
                title={item.label}
                onClick={() => openNavView(item.id)}
              >
                <Icon name={item.icon} size={17} />
                <span className="sidebar-label">{item.label}</span>
                {count !== null && count > 0 && <em className="nav-badge">{count}</em>}
              </button>
            )
          })}
          <button
            type="button"
            className="nav-item"
            title="Quét trùng lặp"
            onClick={() => {
              setShowDuplicatesModal(true)
              setSidebarOpen(false)
            }}
          >
            <Icon name="copy" size={17} />
            <span className="sidebar-label">Quét trùng lặp</span>
          </button>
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
                    title={
                      col.linkedFolderPath
                        ? `${col.name} (${col.videoCount} video) • Thư mục: ${col.linkedFolderPath}`
                        : `${col.name} (${col.videoCount} video)`
                    }
                    onClick={() => openCollection(col.id)}
                  >
                    <span className="col-dot" style={{ background: col.color }} />
                    <span className="truncate sidebar-label">{col.name}</span>
                    {col.isVolumeOffline ? (
                      <span
                        className="nav-usb-offline sidebar-label"
                        title={`USB "${col.linkedVolumeLabel || col.linkedVolumeDrive || 'rời'}" đang rút (${col.offlineVideoCount} video được bảo toàn)`}
                      >
                        <Icon name="usb" size={11} />
                      </span>
                    ) : (
                      col.linkedFolderPath && (
                        <span className="nav-folder-dot sidebar-label" title={col.linkedFolderPath}>
                          <Icon name="folder" size={11} />
                        </span>
                      )
                    )}
                    <em className="nav-badge">
                      {col.isVolumeOffline && col.videoCount === 0
                        ? `${col.offlineVideoCount}`
                        : col.videoCount}
                    </em>
                  </button>
                  <div className="nav-item-actions">
                    <button
                      type="button"
                      className="nav-item-act"
                      title="Chỉnh sửa tên & màu bộ sưu tập"
                      onClick={(e) => {
                        e.stopPropagation()
                        setEditingCollection(col)
                      }}
                    >
                      <Icon name="edit" size={13} />
                    </button>
                    <button
                      type="button"
                      className="nav-item-act is-danger"
                      title="Xóa bộ sưu tập"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDeleteCollection(col)
                      }}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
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
                title={
                  watcherCount > 0
                    ? `Đang theo dõi tự động ${watcherCount} thư mục theo thời gian thực`
                    : toolsInfo.ffmpeg
                      ? 'Có FFmpeg'
                      : 'MP4 Native + Web Engine'
                }
              >
                {watcherCount > 0 ? `● Live (${watcherCount})` : toolsInfo.ffmpeg ? 'FFmpeg' : 'MP4 Native'}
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
              {searchQuery ? (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                >
                  ×
                </button>
              ) : (
                <button
                  type="button"
                  className="cmd-trigger-pill desktop-only"
                  onClick={() => setShowCommandPalette(true)}
                  title="Mở Command Palette nhảy nhanh (Ctrl+K)"
                >
                  Ctrl K
                </button>
              )}
            </div>
          </div>

          <div className="topbar-right">
            {view !== 'timeline' && (
              <select
                className="toolbar-select topbar-sort-select"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                aria-label="Sắp xếp video"
                title="Sắp xếp danh sách video"
              >
                {selectedCollectionId && (
                  <option value="collection_order">Thứ tự tùy chỉnh (kéo thả)</option>
                )}
                <option value="recorded_desc">Ngày ghi: Mới → Cũ</option>
                <option value="recorded_asc">Ngày ghi: Cũ → Mới</option>
                <option value="created_desc">Nhập kho: Mới nhất</option>
                <option value="created_asc">Nhập kho: Cũ nhất</option>
                <option value="updated_desc">Vừa chỉnh sửa gần nhất</option>
                <option value="title_asc">Tên: A → Z</option>
                <option value="title_desc">Tên: Z → A</option>
                <option value="duration_desc">Thời lượng: Dài → Ngắn</option>
                <option value="duration_asc">Thời lượng: Ngắn → Dài</option>
                <option value="size_desc">Dung lượng: Lớn → Nhỏ</option>
                <option value="size_asc">Dung lượng: Nhỏ → Lớn</option>
                <option value="rating_desc">Đánh giá cao nhất</option>
                <option value="watch_count_desc">Xem nhiều nhất</option>
              </select>
            )}

            <div className="popover-anchor">
              <button
                type="button"
                className={`btn btn-sm ${
                  showFilterPopover || activeFilterCount > 0 ? 'btn-rose' : 'btn-secondary'
                }`}
                onClick={() => setShowFilterPopover((v) => !v)}
                title="Bộ lọc tình trạng chỉnh sửa, trạng thái xem, thời lượng và cách nhóm"
              >
                <Icon name="sliders" size={15} /> Bộ lọc
                {activeFilterCount > 0 && <em className="filter-btn-badge">{activeFilterCount}</em>}
              </button>
              {showFilterPopover && (
                <FilterPopover
                  showGroupBy={!activeCollection && view !== 'timeline' && !activeSeriesName}
                  statusFilter={statusFilter}
                  watchStatus={watchStatus}
                  durationFilter={durationFilter}
                  resolution={resolution}
                  groupBy={groupBy}
                  stackSeries={stackSeries}
                  includeOffline={includeOffline}
                  offlineVideoCount={stats.offlineVideoCount || 0}
                  onChangeStatus={(val) => {
                    clearSelection()
                    setStatusFilter(val)
                  }}
                  onChangeWatchStatus={(val) => {
                    clearSelection()
                    setWatchStatus(val)
                  }}
                  onChangeDuration={(val) => {
                    clearSelection()
                    setDurationFilter(val)
                  }}
                  onChangeResolution={(val) => {
                    clearSelection()
                    setResolution(val)
                  }}
                  onChangeGroupBy={setGroupBy}
                  onToggleStackSeries={() => setStackSeries((v) => !v)}
                  onToggleIncludeOffline={() => setIncludeOffline((v) => !v)}
                  onReset={() => {
                    clearSelection()
                    setStatusFilter('all')
                    setWatchStatus('all')
                    setDurationFilter('all')
                    setResolution('all')
                    setGroupBy('none')
                    setStackSeries(true)
                    setIncludeOffline(false)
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
              className="icon-btn icon-btn-badged"
              onClick={() => {
                setMobileConnectTab('')
                setShowMobileConnect(true)
              }}
              title={
                phoneDeleteQueueCount + phoneAlbumQueueCount > 0
                  ? `Kết nối Điện thoại — ${phoneDeleteQueueCount} chờ xóa iPhone • ${phoneAlbumQueueCount} chờ Album iPhone`
                  : 'Kết nối Điện thoại & Phím tắt iPhone (QR / Shortcuts)'
              }
            >
              <Icon name="smartphone" size={17} />
              {phoneDeleteQueueCount + phoneAlbumQueueCount > 0 && (
                <span className="phone-sync-badge">
                  {phoneDeleteQueueCount + phoneAlbumQueueCount > 99
                    ? '99+'
                    : phoneDeleteQueueCount + phoneAlbumQueueCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="icon-btn desktop-only"
              onClick={() => setShowShortcuts(true)}
              title="Danh sách phím tắt (?)"
            >
              <Icon name="keyboard" size={17} />
            </button>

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
          {activeCollection && !activeSeriesName ? (
            <CollectionHeroBanner
              collection={activeCollection}
              videos={videos}
              displayedCount={displayedVideos.length}
              canDragReorder={canDragReorder}
              collectionTagsCount={collectionTags.length}
              showColTagTools={showColTagTools}
              pickingFiles={pickingFiles}
              isRemoteClient={isRemoteClient}
              hasActiveFilters={
                selectedCategoryId !== 'all' ||
                selectedTagId !== '' ||
                selectedColTagIds.length > 0 ||
                debouncedQuery !== '' ||
                activeFilterCount > 0
              }
              onEditCollection={() => setEditingCollection(activeCollection)}
              onCoverUpdated={(msg) => {
                loadTaxonomy()
                if (msg) notify(msg)
              }}
              onPlayAll={() => playQueue(displayedVideos)}
              onImportFiles={handlePickNativeFiles}
              onScanFolder={() => setShowFolderScanner(true)}
              onSendToPhoneAlbum={() => {
                if (displayedVideos.length > 0) setPhoneAlbumVideos(displayedVideos)
              }}
              onToggleTagTools={() => setShowColTagTools((v) => !v)}
              onClearFilters={() => {
                clearSelection()
                setSelectedCategoryId('all')
                setSelectedTagId('')
                setSelectedColTagIds([])
                setActiveSeriesName('')
                setSearchQuery('')
                setResolution('all')
                setStatusFilter('all')
                setWatchStatus('all')
                setDurationFilter('all')
                setGroupBy('none')
              }}
            />
          ) : (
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
                <div className="page-title-row">
                  <h2>{pageTitle}</h2>
                </div>
                <p className="page-subtitle">
                  {displayedVideos.length} video
                  {canDragReorder ? ' • Kéo thả để đổi thứ tự phát' : ''}
                </p>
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

                {(selectedCategoryId !== 'all' ||
                  selectedTagId ||
                  selectedColTagIds.length > 0 ||
                  debouncedQuery ||
                  activeFilterCount > 0) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      clearSelection()
                      setSelectedCategoryId('all')
                      setSelectedTagId('')
                      setSelectedColTagIds([])
                      setActiveSeriesName('')
                      setSearchQuery('')
                      setResolution('all')
                      setStatusFilter('all')
                      setWatchStatus('all')
                      setDurationFilter('all')
                      setGroupBy('none')
                    }}
                  >
                    Xóa bộ lọc
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Active Filter Pills Summary */}
          {(activeTag ||
            statusFilter !== 'all' ||
            watchStatus !== 'all' ||
            durationFilter !== 'all' ||
            resolution !== 'all') && (
            <div className="active-filters-strip">
              <span className="muted-label">Đang lọc:</span>
              {activeTag && (
                <span className="tag-chip">
                  #{activeTag.name}
                  <button type="button" onClick={() => setSelectedTagId('')}>
                    ×
                  </button>
                </span>
              )}
              {statusFilter !== 'all' && (
                <span className="tag-chip">
                  {STATUS_LABELS[statusFilter] || statusFilter}
                  <button type="button" onClick={() => setStatusFilter('all')}>
                    ×
                  </button>
                </span>
              )}
              {watchStatus !== 'all' && (
                <span className="tag-chip">
                  {WATCH_LABELS[watchStatus] || watchStatus}
                  <button type="button" onClick={() => setWatchStatus('all')}>
                    ×
                  </button>
                </span>
              )}
              {durationFilter !== 'all' && (
                <span className="tag-chip">
                  {DURATION_LABELS[durationFilter] || durationFilter}
                  <button type="button" onClick={() => setDurationFilter('all')}>
                    ×
                  </button>
                </span>
              )}
              {resolution !== 'all' && (
                <span className="tag-chip">
                  {resolution.toUpperCase()}
                  <button type="button" onClick={() => setResolution('all')}>
                    ×
                  </button>
                </span>
              )}
            </div>
          )}

          {/* Scalable 1-Row Category Tab Bar (Top populated + Searchable Picker for 100+ categories) */}
          {!activeSeriesName && categories.length > 0 && (
            <nav className="category-tab-bar" aria-label="Lọc theo loại hình video">
              <div className="category-tabs-rail">
                <button
                  type="button"
                  className={`cat-tab-pill ${selectedCategoryId === 'all' ? 'is-active' : ''}`}
                  onClick={() => {
                    clearSelection()
                    setSelectedCategoryId('all')
                  }}
                >
                  <span>Tất cả</span>
                  <em>{scopeTotal}</em>
                </button>

                {quickCategoryTabs.map((cat) => {
                  const count = categoryCounts[cat.id] || 0
                  const active = selectedCategoryId === cat.id
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      className={`cat-tab-pill ${active ? 'is-active' : ''} ${
                        count === 0 && !active ? 'is-empty' : ''
                      }`}
                      onClick={() => {
                        clearSelection()
                        setSelectedCategoryId((cur) => (cur === cat.id ? 'all' : cat.id))
                      }}
                    >
                      <span className="col-dot" style={{ background: cat.color }} />
                      <span>{cat.name}</span>
                      <em>{count}</em>
                    </button>
                  )
                })}
              </div>

              <div className="popover-anchor category-picker-anchor">
                <button
                  type="button"
                  className={`cat-tab-more-btn ${showCategoryPicker ? 'is-open' : ''}`}
                  onClick={() => setShowCategoryPicker((v) => !v)}
                  title="Xem, tìm kiếm toàn bộ loại hình hoặc tạo loại hình mới"
                >
                  {hiddenCategoryCount > 0 ? (
                    <>
                      <span>+{hiddenCategoryCount} loại khác</span>
                      <span className="cat-caret">▾</span>
                    </>
                  ) : (
                    <>
                      <Icon name="plus" size={13} />
                      <span>Loại hình</span>
                    </>
                  )}
                </button>

                {showCategoryPicker && (
                  <CategoryPickerPopover
                    categories={categories}
                    categoryCounts={categoryCounts}
                    scopeTotal={scopeTotal}
                    selectedCategoryId={selectedCategoryId}
                    canCreate={true}
                    onSelect={(catId) => {
                      clearSelection()
                      setSelectedCategoryId(catId)
                    }}
                    onCreateCategory={handleCreateCustomCategory}
                    onDeleteCategory={handleDeleteCustomCategory}
                    onClose={() => setShowCategoryPicker(false)}
                  />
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
                <ChronothecaLogo size={54} />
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
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handlePickNativeFiles}
                  disabled={pickingFiles}
                >
                  <Icon name="folderOpen" size={16} /> Chọn video từ máy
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
              {collectionGroups.map((group) => {
                const colObj = group.collectionId
                  ? collections.find((c) => c.id === group.collectionId) || null
                  : null
                return (
                  <section key={group.key} className="grouped-section">
                    <header className="grouped-section-head">
                      <div className="grouped-section-title">
                        {colObj ? (
                          <CollectionMiniCollage collection={colObj} />
                        ) : (
                          <span className="col-dot" style={{ background: group.color }} />
                        )}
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
                )
              })}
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
          collections={collections}
          isRemoteClient={isRemoteClient}
          onClose={() => setShowUpload(false)}
          onCompleted={() => {
            refreshAll()
            notify('Thư viện đã được cập nhật')
          }}
        />
      )}

      <BatchActionBar
        selectedIds={effectiveSelectedIds}
        totalVisibleCount={displayedVideos.length}
        collections={collections}
        categories={categories}
        activeCollection={activeCollection}
        onSelectAll={() =>
          setSelectedVideoIds(
            effectiveSelectedIds.length >= displayedVideos.length
              ? []
              : displayedVideos.map((v) => v.id),
          )
        }
        onClear={clearSelection}
        onCategoriesUpdated={(nextCats) => setCategories(nextCats)}
        onDone={(msg, { clearSelection: shouldClear } = {}) => {
          if (shouldClear) clearSelection()
          refreshAll()
          if (msg) notify(msg)
        }}
        onRequestMove={handleBatchMove}
        onRequestTransferDrive={() => {
          const picked = displayedVideos.filter((v) => effectiveSelectedIds.includes(v.id))
          if (picked.length > 0) {
            if (miniSession && picked.some((v) => v.id === miniSession.video.id)) {
              setMiniSession(null)
            }
            setTransferDriveState({ videos: picked })
          }
        }}
        onRequestRename={handleBatchRename}
        onRequestPhoneAlbum={() => {
          const picked = displayedVideos.filter((v) => effectiveSelectedIds.includes(v.id))
          if (picked.length > 0) setPhoneAlbumVideos(picked)
        }}
        onRequestDelete={handleBatchDelete}
        isRemoteClient={isRemoteClient}
      />

      {transferDriveState && (
        <TransferToDriveModal
          videos={transferDriveState.videos}
          onBeforeTransfer={transferDriveState.onBeforeTransfer}
          onClose={() => setTransferDriveState(null)}
          onTransferred={(msg) => {
            setTransferDriveState(null)
            clearSelection()
            refreshAll()
            if (msg) notify(msg)
          }}
        />
      )}

      {phoneAlbumVideos && (
        <PhoneAlbumModal
          videos={phoneAlbumVideos}
          collections={collections}
          onClose={() => setPhoneAlbumVideos(null)}
          onQueued={(msg, pendingCnt) => {
            if (typeof pendingCnt === 'number') setPhoneAlbumQueueCount(pendingCnt)
            clearSelection()
            notify(msg)
          }}
          onOpenMobileGuide={() => {
            setMobileConnectTab('album-sync')
            setShowMobileConnect(true)
          }}
        />
      )}

      {moveVideosList && (
        <MoveToCollectionModal
          videos={moveVideosList}
          collections={collections}
          activeCollection={activeCollection}
          onClose={() => setMoveVideosList(null)}
          onMoved={(msg) => {
            setMoveVideosList(null)
            clearSelection()
            refreshAll()
            if (msg) notify(msg)
          }}
        />
      )}

      {batchRenameVideos && (
        <BatchRenameModal
          videos={batchRenameVideos}
          onClose={() => setBatchRenameVideos(null)}
          onRenamed={(msg) => {
            setBatchRenameVideos(null)
            clearSelection()
            refreshAll()
            if (msg) notify(msg)
          }}
        />
      )}

      {batchDeleteVideos && (
        <DeleteVideoModal
          videos={batchDeleteVideos}
          onClose={() => setBatchDeleteVideos(null)}
          onDeleted={(removedIds, msg) => {
            const removedSet = new Set(removedIds)
            setBatchDeleteVideos(null)
            setSelectedVideoIds([])
            setSelectionMode(false)
            setVideos((prev) => prev.filter((item) => !removedSet.has(item.id)))
            refreshAll()
            notify(msg || `Đã xóa ${removedIds.length} video`)
          }}
        />
      )}

      {quickEditVideo && (
        <QuickEditModal
          video={quickEditVideo}
          categories={categories}
          isRemoteClient={isRemoteClient}
          onClose={() => setQuickEditVideo(null)}
          onCategoriesUpdated={(nextCats) => setCategories(nextCats)}
          onRequestPhoneAlbum={(vidObj) => {
            if (vidObj) setPhoneAlbumVideos([vidObj])
          }}
          onRequestTransferDrive={(vidObj) => {
            if (vidObj) {
              if (miniSession?.video?.id === vidObj.id) setMiniSession(null)
              setTransferDriveState({ videos: [vidObj] })
            }
          }}
          onSaved={(updated, msg) => {
            setVideos((prev) =>
              prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
            )
            loadVideos({ silent: true })
            if (msg) notify(msg)
          }}
          onDeleted={(deletedId, msg) => {
            setQuickEditVideo(null)
            setVideos((prev) => prev.filter((item) => item.id !== deletedId))
            refreshAll()
            notify(msg || 'Đã xóa video khỏi thư viện')
          }}
        />
      )}

      {showFolderScanner && (
        <FolderScannerModal
          collections={collections}
          defaultCollectionId={selectedCollectionId}
          onClose={() => setShowFolderScanner(false)}
          onScanned={() => refreshAll()}
          onOpenMobileConnect={() => setShowMobileConnect(true)}
        />
      )}

      {showMobileConnect && (
        <MobileConnectModal
          collections={collections}
          activeCollectionId={selectedCollectionId}
          isRemoteClient={isRemoteClient}
          defaultTab={
            mobileConnectTab ||
            (phoneAlbumQueueCount > 0
              ? 'album-sync'
              : phoneDeleteQueueCount > 0
                ? 'delete-sync'
                : isRemoteClient
                  ? 'shortcut'
                  : 'qr')
          }
          onQueueChanged={(cnt) => setPhoneDeleteQueueCount(cnt)}
          onAlbumQueueChanged={(cnt) => setPhoneAlbumQueueCount(cnt)}
          onClose={() => {
            setShowMobileConnect(false)
            setMobileConnectTab('')
          }}
        />
      )}

      {(showCollectionModal || editingCollection) && (
        <CollectionModal
          key={editingCollection?.id || 'new-collection'}
          collection={editingCollection}
          onClose={() => {
            setShowCollectionModal(false)
            setEditingCollection(null)
          }}
          onSaved={(savedCol, isEdit, folderSync) => {
            refreshAll({ silent: true })
            if (folderSync?.renamed) {
              notify(
                `Đã đổi tên "${savedCol?.name || ''}" & thư mục gốc trên ổ đĩa (cập nhật ${folderSync.updatedVideosCount} video)`,
              )
            } else {
              notify(
                isEdit
                  ? `Đã cập nhật bộ sưu tập "${savedCol?.name || ''}"`
                  : `Đã tạo bộ sưu tập "${savedCol?.name || ''}"`,
              )
            }
          }}
        />
      )}

      {showDuplicatesModal && (
        <DuplicatesModal
          onClose={() => setShowDuplicatesModal(false)}
          onResolved={(msg) => {
            refreshAll()
            if (msg) notify(msg)
          }}
        />
      )}

      {showCommandPalette && (
        <CommandPaletteModal
          collections={collections}
          categories={categories}
          videos={videos}
          theme={theme}
          sidebarCollapsed={sidebarCollapsed}
          onClose={() => setShowCommandPalette(false)}
          onOpenVideo={(v) => {
            setMiniSession(null)
            setCustomPlayQueue(null)
            setActiveVideoId(v.id)
          }}
          onQuickEditVideo={(v) => {
            if (miniSession?.video?.id === v.id) setMiniSession(null)
            setQuickEditVideo(v)
          }}
          onOpenCollection={(colId) => openCollection(colId)}
          onSelectCategory={(catId) => {
            clearSelection()
            setActiveSeriesName('')
            setSelectedCategoryId(catId)
          }}
          onOpenSeries={(seriesName) => {
            clearSelection()
            setActiveSeriesName(seriesName)
          }}
          onAction={(actionId) => {
            if (actionId === 'import_files') handlePickNativeFiles()
            else if (actionId === 'scan_folder') setShowFolderScanner(true)
            else if (actionId === 'rescan_all') handleRescanAllFolders()
            else if (actionId === 'new_collection') setShowCollectionModal(true)
            else if (actionId === 'open_duplicates') setShowDuplicatesModal(true)
            else if (actionId === 'toggle_theme')
              setTheme((t) => (t === 'light' ? 'dark' : 'light'))
            else if (actionId === 'toggle_sidebar') setSidebarCollapsed((v) => !v)
            else if (actionId === 'open_shortcuts') setShowShortcuts(true)
          }}
        />
      )}

      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}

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
          isRemoteClient={isRemoteClient}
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
          onRequestPhoneAlbum={(vidObj) => {
            if (vidObj) setPhoneAlbumVideos([vidObj])
          }}
          onRequestTransferDrive={(vidObj, releaseHandle) => {
            if (vidObj) {
              setTransferDriveState({
                videos: [vidObj],
                onBeforeTransfer: async () => {
                  if (typeof releaseHandle === 'function') await releaseHandle()
                  setActiveVideoId(null)
                },
              })
            }
          }}
          onVideoDeleted={(deletedId, msg) => {
            setActiveVideoId(null)
            setVideos((prev) => prev.filter((item) => item.id !== deletedId))
            refreshAll()
            notify(msg || 'Đã xóa video khỏi thư viện')
          }}
        />
      )}
    </div>
  )
}
