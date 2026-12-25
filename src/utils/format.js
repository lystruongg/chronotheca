export function formatDuration(seconds) {
  const sec = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function formatTotalDuration(seconds) {
  const sec = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (h > 0) return `${h}g ${m}p`
  if (m > 0) return `${m} phút`
  return `${sec} giây`
}

export function formatFileSize(bytes) {
  const size = Number(bytes) || 0
  if (size < 1024) return `${size} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = size / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[idx]}`
}

export function formatResolutionBadge(width, height) {
  const h = Number(height) || 0
  const w = Number(width) || 0
  if (h >= 2160 || w >= 3840) return '4K'
  if (h >= 1440) return '2K'
  if (h >= 1080) return '1080p'
  if (h >= 720) return '720p'
  if (h > 0) return `${h}p`
  return ''
}

export function formatDateShort(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d)
}

export function formatDateInputValue(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatMonthHeading(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Không rõ thời gian'
  const month = d.getMonth() + 1
  const year = d.getFullYear()
  return `Tháng ${month}, ${year}`
}

export function groupVideosByTimeline(videos) {
  const groups = new Map()
  for (const video of videos) {
    const d = new Date(video.recordedAt || video.createdAt)
    const key = Number.isNaN(d.getTime())
      ? 'unknown'
      : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const label = formatMonthHeading(video.recordedAt || video.createdAt)
    if (!groups.has(key)) {
      groups.set(key, { key, label, videos: [], totalDuration: 0 })
    }
    const group = groups.get(key)
    group.videos.push(video)
    group.totalDuration += Number(video.duration) || 0
  }
  return Array.from(groups.values())
}

export function groupVideosByCollection(videos) {
  const groups = new Map()
  const unassigned = []

  for (const video of videos) {
    const cols = video.collections || []
    if (cols.length === 0) {
      unassigned.push(video)
      continue
    }
    for (const col of cols) {
      if (!groups.has(col.id)) {
        groups.set(col.id, {
          key: col.id,
          collectionId: col.id,
          label: col.name,
          color: col.color || '#e48ea6',
          videos: [],
          totalDuration: 0,
        })
      }
      const g = groups.get(col.id)
      g.videos.push(video)
      g.totalDuration += Number(video.duration) || 0
    }
  }

  const list = Array.from(groups.values()).sort((a, b) => b.videos.length - a.videos.length)
  if (unassigned.length > 0) {
    list.push({
      key: '__unassigned__',
      collectionId: '',
      label: 'Chưa thuộc bộ sưu tập',
      color: '#9e8c96',
      videos: unassigned,
      totalDuration: unassigned.reduce((s, v) => s + (Number(v.duration) || 0), 0),
    })
  }
  return list
}

export function groupVideosByCategory(videos, categories = []) {
  const orderMap = new Map(categories.map((c, i) => [c.id, i]))
  const groups = new Map()

  for (const video of videos) {
    const cat = video.category || { id: 'other', name: 'Khác', shortLabel: 'Khác', color: '#9e8c96' }
    if (!groups.has(cat.id)) {
      groups.set(cat.id, {
        key: cat.id,
        categoryId: cat.id,
        label: cat.name,
        color: cat.color || '#e48ea6',
        videos: [],
        totalDuration: 0,
      })
    }
    const g = groups.get(cat.id)
    g.videos.push(video)
    g.totalDuration += Number(video.duration) || 0
  }

  return Array.from(groups.values()).sort(
    (a, b) => (orderMap.get(a.categoryId) ?? 99) - (orderMap.get(b.categoryId) ?? 99),
  )
}

/**
 * Collapses videos sharing the same non-empty seriesName (2+ episodes) into Series Stack entries.
 */
export function buildSeriesStacks(videos) {
  const seriesBuckets = new Map()
  for (const v of videos) {
    const key = (v.seriesName || '').trim().toLowerCase()
    if (!key) continue
    if (!seriesBuckets.has(key)) seriesBuckets.set(key, [])
    seriesBuckets.get(key).push(v)
  }

  const emitted = new Set()
  const items = []

  for (const v of videos) {
    const key = (v.seriesName || '').trim().toLowerCase()
    if (key && (seriesBuckets.get(key)?.length || 0) >= 2) {
      if (emitted.has(key)) continue
      emitted.add(key)
      const list = seriesBuckets.get(key)
      const totalDuration = list.reduce((s, item) => s + (Number(item.duration) || 0), 0)
      items.push({
        type: 'series',
        key: `series:${key}`,
        seriesName: list[0].seriesName,
        videos: list,
        coverVideo: list.find((x) => x.thumbnailUrl) || list[0],
        category: list[0].category,
        totalDuration,
      })
    } else {
      items.push({ type: 'video', key: v.id, video: v })
    }
  }

  return items
}
