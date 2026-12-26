import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api/client'
import { formatDuration } from '../utils/format'
import { Icon } from './Icons'

export function CommandPaletteModal({
  collections = [],
  categories = [],
  videos = [],
  theme = 'light',
  sidebarCollapsed = false,
  onClose,
  onOpenVideo,
  onQuickEditVideo,
  onOpenCollection,
  onSelectCategory,
  onOpenSeries,
  onAction,
}) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [remoteVideos, setRemoteVideos] = useState(null)
  const listRef = useRef(null)

  useEffect(() => {
    const clean = query.trim()
    if (!clean) return
    let cancelled = false
    const timer = setTimeout(() => {
      api
        .listVideos({ q: clean, sort: 'updated_desc' })
        .then((res) => {
          if (!cancelled) setRemoteVideos(res.videos || [])
        })
        .catch(() => {})
    }, 140)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const effectiveVideos = query.trim() && remoteVideos !== null ? remoteVideos : videos

  const flatItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matchText = (text) => !q || String(text || '').toLowerCase().includes(q)
    const items = []

    // 1. Collections
    const matchedCols = collections.filter((c) => matchText(c.name) || matchText(c.description))
    for (const col of matchedCols.slice(0, q ? 8 : 4)) {
      items.push({
        id: `col-${col.id}`,
        group: 'Bộ sưu tập',
        label: col.name,
        sub: `${col.videoCount} video`,
        color: col.color,
        kind: 'collection',
        payload: col,
      })
    }

    // 2. Categories
    const matchedCats = categories.filter(
      (c) => matchText(c.name) || matchText(c.shortLabel),
    )
    for (const cat of matchedCats.slice(0, q ? 8 : 5)) {
      items.push({
        id: `cat-${cat.id}`,
        group: 'Loại hình video',
        label: cat.name,
        sub: cat.isBuiltin ? 'Mặc định' : 'Tùy chỉnh',
        color: cat.color,
        kind: 'category',
        payload: cat,
      })
    }

    // 3. Unique Series
    const seriesMap = new Map()
    for (const v of effectiveVideos) {
      const s = (v.seriesName || '').trim()
      if (!s) continue
      const key = s.toLowerCase()
      if (!seriesMap.has(key)) seriesMap.set(key, { name: s, count: 0 })
      seriesMap.get(key).count += 1
    }
    const matchedSeries = Array.from(seriesMap.values()).filter((s) => matchText(s.name))
    for (const ser of matchedSeries.slice(0, 5)) {
      items.push({
        id: `series-${ser.name}`,
        group: 'Series / Chương trình',
        label: ser.name,
        sub: `${ser.count} tập`,
        icon: 'film',
        kind: 'series',
        payload: ser.name,
      })
    }

    // 4. Videos
    const matchedVideos = effectiveVideos.filter(
      (v) =>
        matchText(v.title) ||
        matchText(v.author) ||
        matchText(v.seriesName) ||
        matchText(v.filename),
    )
    for (const v of matchedVideos.slice(0, q ? 10 : 5)) {
      items.push({
        id: `vid-${v.id}`,
        group: 'Video',
        label: v.title,
        sub: [v.category?.shortLabel, v.duration > 0 ? formatDuration(v.duration) : '']
          .filter(Boolean)
          .join(' • '),
        thumb: v.thumbnailUrl,
        kind: 'video',
        payload: v,
      })
    }

    // 5. Quick Actions
    const quickActions = [
      {
        id: 'act-import',
        label: 'Nhập video từ máy tính (không sao chép)',
        sub: 'Mở hộp thoại chọn tệp gốc',
        icon: 'folderOpen',
        action: 'import_files',
      },
      {
        id: 'act-scan',
        label: 'Quét thư mục cục bộ',
        sub: 'Liên kết nguyên thư mục vào kho hoặc bộ sưu tập',
        icon: 'folderPlus',
        action: 'scan_folder',
      },
      {
        id: 'act-rescan',
        label: 'Quét lại tất cả thư mục đã liên kết',
        sub: 'Đồng bộ video mới thêm trên ổ đĩa',
        icon: 'refresh',
        action: 'rescan_all',
      },
      {
        id: 'act-new-col',
        label: 'Tạo bộ sưu tập mới',
        sub: 'Gom nhóm video theo chủ đề, nhóm nhạc, phim...',
        icon: 'plus',
        action: 'new_collection',
      },
      {
        id: 'act-dup',
        label: 'Quét video trùng lặp',
        sub: 'Phát hiện bản sao giống hệt & dọn dung lượng',
        icon: 'copy',
        action: 'open_duplicates',
      },
      {
        id: 'act-theme',
        label: theme === 'light' ? 'Chuyển sang giao diện Tối (Velvet Rose)' : 'Chuyển sang giao diện Sáng (Rose Pearl)',
        sub: 'Đổi tông màu hiển thị',
        icon: theme === 'light' ? 'moon' : 'sun',
        action: 'toggle_theme',
      },
      {
        id: 'act-sidebar',
        label: sidebarCollapsed ? 'Mở rộng thanh Sidebar' : 'Thu gọn thanh Sidebar thành thanh icon',
        sub: 'Tối ưu không gian xem lưới video',
        icon: 'panelLeft',
        action: 'toggle_sidebar',
      },
      {
        id: 'act-shortcuts',
        label: 'Xem danh sách phím tắt (?)',
        sub: 'Điều hướng J/K, sửa nhanh E, thêm bộ C, xóa Del...',
        icon: 'keyboard',
        action: 'open_shortcuts',
      },
    ]

    for (const act of quickActions) {
      if (matchText(act.label) || matchText(act.sub)) {
        items.push({
          ...act,
          group: 'Lệnh nhanh',
          kind: 'action',
        })
      }
    }

    return items
  }, [categories, collections, effectiveVideos, query, sidebarCollapsed, theme])

  const safeIndex = Math.min(activeIndex, Math.max(0, flatItems.length - 1))

  const runItem = (item, shiftKey = false) => {
    if (!item) return
    onClose()
    if (item.kind === 'video') {
      if (shiftKey) onQuickEditVideo?.(item.payload)
      else onOpenVideo?.(item.payload)
    } else if (item.kind === 'collection') {
      onOpenCollection?.(item.payload.id)
    } else if (item.kind === 'category') {
      onSelectCategory?.(item.payload.id)
    } else if (item.kind === 'series') {
      onOpenSeries?.(item.payload)
    } else if (item.kind === 'action') {
      onAction?.(item.action)
    }
  }

  useEffect(() => {
    const activeEl = listRef.current?.querySelector('.cmd-item.is-active')
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [safeIndex])

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (flatItems.length === 0 ? 0 : (i + 1) % flatItems.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) =>
        flatItems.length === 0 ? 0 : (i - 1 + flatItems.length) % flatItems.length,
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      runItem(flatItems[safeIndex], e.shiftKey)
    }
  }

  // Group items preserving flat index for keyboard highlight
  const grouped = useMemo(() => {
    const map = []
    let curGroup = null
    flatItems.forEach((item, idx) => {
      if (!curGroup || curGroup.name !== item.group) {
        curGroup = { name: item.group, entries: [] }
        map.push(curGroup)
      }
      curGroup.entries.push({ item, idx })
    })
    return map
  }, [flatItems])

  return (
    <div className="modal-backdrop cmd-backdrop" onClick={onClose}>
      <div
        className="cmd-palette"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-label="Tìm kiếm và điều hướng nhanh"
      >
        <div className="cmd-search-head">
          <Icon name="search" size={18} />
          <input
            type="text"
            placeholder="Nhảy nhanh tới Bộ sưu tập, Loại hình, Series, Video hoặc Lệnh..."
            value={query}
            onChange={(e) => {
              const val = e.target.value
              setQuery(val)
              setActiveIndex(0)
              if (!val.trim()) setRemoteVideos(null)
            }}
            autoFocus
          />
          <kbd className="cmd-kbd">ESC</kbd>
        </div>

        <div ref={listRef} className="cmd-results">
          {flatItems.length === 0 ? (
            <div className="cmd-empty">Không tìm thấy mục nào khớp &ldquo;{query}&rdquo;</div>
          ) : (
            grouped.map((g) => (
              <div key={g.name} className="cmd-group">
                <div className="cmd-group-label">{g.name}</div>
                {g.entries.map(({ item, idx }) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`cmd-item ${idx === safeIndex ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={(e) => runItem(item, e.shiftKey)}
                  >
                    {item.kind === 'video' ? (
                      <div className="cmd-thumb">
                        {item.thumb ? (
                          <img src={item.thumb} alt="" />
                        ) : (
                          <Icon name="film" size={14} />
                        )}
                      </div>
                    ) : item.color ? (
                      <span className="cmd-dot-wrap">
                        <span className="col-dot" style={{ background: item.color }} />
                      </span>
                    ) : (
                      <span className="cmd-icon-wrap">
                        <Icon name={item.icon || 'sparkles'} size={15} />
                      </span>
                    )}
                    <div className="cmd-item-text">
                      <strong className="truncate">{item.label}</strong>
                      {item.sub && <span className="truncate">{item.sub}</span>}
                    </div>
                    {idx === safeIndex && (
                      <span className="cmd-enter-hint">
                        {item.kind === 'video' ? 'Enter phát • Shift+Enter sửa' : 'Enter ↵'}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>

        <footer className="cmd-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Di chuyển
          </span>
          <span>
            <kbd>Enter</kbd> Mở
          </span>
          <span>
            <kbd>Shift</kbd>+<kbd>Enter</kbd> Sửa nhanh video
          </span>
          <span>
            <kbd>Ctrl</kbd>+<kbd>K</kbd> Đóng/Mở
          </span>
        </footer>
      </div>
    </div>
  )
}
