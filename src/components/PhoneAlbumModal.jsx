import { useCallback, useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

export function PhoneAlbumModal({
  videos = [],
  collections = [],
  onQueued,
  onOpenMobileGuide,
  onClose,
}) {
  const [albumInput, setAlbumInput] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedAlbums, setSelectedAlbums] = useState([])
  const [phoneAlbums, setPhoneAlbums] = useState([])
  const [knownAlbums, setKnownAlbums] = useState([])
  const [forceResync, setForceResync] = useState(false)
  const [loadingAlbums, setLoadingAlbums] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const fetchAlbums = useCallback(async () => {
    try {
      const res = await api.getPhoneAlbumQueue()
      setPhoneAlbums(res.phoneAlbums || [])
      setKnownAlbums(res.knownAlbums || [])
    } catch {
      // ignore
    } finally {
      setLoadingAlbums(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    api
      .getPhoneAlbumQueue()
      .then((res) => {
        if (cancelled) return
        setPhoneAlbums(res.phoneAlbums || [])
        setKnownAlbums(res.knownAlbums || [])
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingAlbums(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Real-time SSE sync so newly synced iPhone Albums pop up instantly while this modal is open
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    const es = new EventSource('/api/events')
    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data)
        if (msg.type === 'phone-albums-updated' || msg.type === 'phone-album-queue-updated') {
          fetchAlbums()
        }
      } catch {
        // ignore
      }
    }
    return () => es.close()
  }, [fetchAlbums])

  const count = videos.length
  const singleVideo = count === 1 ? videos[0] : null
  const alreadySyncedSet = new Set(
    (singleVideo?.syncedPhoneAlbums || []).map((a) => a.toLowerCase()),
  )

  const phoneAlbumLowerSet = new Set(phoneAlbums.map((a) => a.name.toLowerCase()))
  const extraSuggestions = []
  const seenExtra = new Set(phoneAlbumLowerSet)
  for (const name of [...knownAlbums, ...collections.map((c) => c.name)]) {
    const clean = String(name || '').trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seenExtra.has(key)) continue
    seenExtra.add(key)
    extraSuggestions.push(clean)
  }

  const normalizedSearch = searchTerm.trim().toLowerCase()
  const filteredPhoneAlbums = normalizedSearch
    ? phoneAlbums.filter((a) => a.name.toLowerCase().includes(normalizedSearch))
    : phoneAlbums

  const toggleAlbum = (name) => {
    const clean = name.trim()
    if (!clean) return
    setSelectedAlbums((prev) =>
      prev.some((a) => a.toLowerCase() === clean.toLowerCase())
        ? prev.filter((a) => a.toLowerCase() !== clean.toLowerCase())
        : [...prev, clean],
    )
  }

  const handleAddAlbumInput = async (e) => {
    e.preventDefault()
    const clean = albumInput.trim()
    if (!clean) return
    if (!selectedAlbums.some((a) => a.toLowerCase() === clean.toLowerCase())) {
      setSelectedAlbums((prev) => [...prev, clean])
    }
    setAlbumInput('')
    // Save into phone_albums so next time user just clicks without retyping
    try {
      const res = await api.savePhoneAlbums({ albums: [clean], source: 'manual' })
      if (Array.isArray(res.albums)) setPhoneAlbums(res.albums)
    } catch {
      // non-fatal
    }
  }

  const handleDeleteSavedAlbum = async (e, name) => {
    e.stopPropagation()
    try {
      await api.deletePhoneAlbum(name)
      setPhoneAlbums((prev) => prev.filter((a) => a.name.toLowerCase() !== name.toLowerCase()))
      setSelectedAlbums((prev) => prev.filter((a) => a.toLowerCase() !== name.toLowerCase()))
    } catch {
      // ignore
    }
  }

  const handleSubmit = async () => {
    const finalAlbums = [...selectedAlbums]
    const pendingInput = albumInput.trim()
    if (
      pendingInput &&
      !finalAlbums.some((a) => a.toLowerCase() === pendingInput.toLowerCase())
    ) {
      finalAlbums.push(pendingInput)
    }
    if (finalAlbums.length === 0) {
      setError('Vui lòng chọn ít nhất 1 Album trên iPhone Photos')
      return
    }
    setSaving(true)
    setError('')
    try {
      const res = await api.enqueuePhoneAlbums({
        videoIds: videos.map((v) => v.id),
        albums: finalAlbums,
        forceResync,
      })
      const parts = []
      if (res.queuedCount > 0) {
        parts.push(`Đã xếp ${res.queuedCount} lượt đồng bộ vào Album iPhone`)
      }
      if (res.skippedAlreadySynced > 0) {
        parts.push(`bỏ qua ${res.skippedAlreadySynced} mục trùng (đã có sẵn trong Album)`)
      }
      if (res.skippedAlreadyQueued > 0) {
        parts.push(`${res.skippedAlreadyQueued} mục đang có sẵn trong hàng đợi`)
      }
      onQueued?.(
        parts.join(' • ') || 'Tất cả video đã có trong các Album iPhone này rồi (không trùng lặp)',
        res.pendingCount,
      )
      onClose()
    } catch (err) {
      setError(err.message || 'Không thể xếp hàng đợi Album iPhone')
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" style={{ zIndex: 65 }} onClick={() => !saving && onClose()}>
      <div className="modal-panel" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Chọn Album trên iPhone Photos</h2>
            <p>
              {count > 1
                ? `${count} video đã chọn — bấm tích chọn 1 hoặc nhiều Album (tự chống trùng lặp)`
                : `"${singleVideo?.title || ''}" — chỉ cần bấm chọn Album`}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={saving}>
            <Icon name="close" size={18} />
          </button>
        </header>

        {/* Real iPhone Albums — 1-click selectable list (0 typos!) */}
        <div className="phone-albums-section">
          <div className="phone-queue-head">
            <strong>
              Album trên iPhone ({phoneAlbums.length})
            </strong>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={fetchAlbums}
                title="Làm mới danh sách Album vừa đồng bộ từ iPhone"
              >
                <Icon name="refresh" size={12} /> Làm mới
              </button>
              {onOpenMobileGuide && (
                <button
                  type="button"
                  className="btn btn-rose btn-xs"
                  onClick={() => {
                    onClose()
                    onOpenMobileGuide()
                  }}
                >
                  <Icon name="smartphone" size={12} /> Đồng bộ danh sách
                </button>
              )}
            </div>
          </div>

          {phoneAlbums.length > 6 && (
            <input
              type="text"
              className="text-input"
              placeholder="Tìm nhanh tên Album trên iPhone..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          )}

          {loadingAlbums ? (
            <p className="muted-note" style={{ fontSize: 12, margin: 0 }}>
              Đang tải danh sách Album trên iPhone...
            </p>
          ) : phoneAlbums.length === 0 ? (
            <div className="phone-album-empty-hint">
              <p className="muted-note" style={{ fontSize: 12, margin: 0 }}>
                Chưa đồng bộ danh sách Album từ iPhone. Hãy bấm <strong>Đồng bộ danh sách</strong> (chỉ thêm 2 dòng vào Phím tắt <em>Đồng bộ album</em>) để tất cả Album trên iPhone tự hiện tại đây và bấm chọn không bao giờ sai chính tả!
              </p>
            </div>
          ) : (
            <div className="phone-album-select-grid">
              {filteredPhoneAlbums.map((alb) => {
                const isPicked = selectedAlbums.some(
                  (a) => a.toLowerCase() === alb.name.toLowerCase(),
                )
                const alreadyIn = alreadySyncedSet.has(alb.name.toLowerCase())
                return (
                  <div
                    key={alb.name}
                    role="button"
                    tabIndex={0}
                    className={`phone-album-select-item ${isPicked ? 'is-selected' : ''}`}
                    onClick={() => toggleAlbum(alb.name)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        toggleAlbum(alb.name)
                      }
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isPicked}
                      readOnly
                      tabIndex={-1}
                      aria-hidden="true"
                    />
                    <span className="phone-album-select-name" title={alb.name}>
                      {alb.name}
                    </span>
                    {alreadyIn && <span className="phone-album-synced-tag">đã có</span>}
                    {alb.source === 'manual' && (
                      <button
                        type="button"
                        className="phone-album-del-btn"
                        title="Xóa khỏi danh sách gợi ý"
                        onClick={(e) => handleDeleteSavedAlbum(e, alb.name)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Fallback manual add (for brand-new empty albums on iPhone) */}
        <form className="phone-album-add-row" onSubmit={handleAddAlbumInput}>
          <input
            type="text"
            className="text-input"
            placeholder="Thêm tên Album mới (nếu Album đó trên iPhone đang trống)..."
            value={albumInput}
            onChange={(e) => setAlbumInput(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary btn-sm">
            + Lưu
          </button>
        </form>

        {extraSuggestions.length > 0 && (
          <div className="field-label">
            <span>Gợi ý thêm từ tên Bộ sưu tập</span>
            <div className="phone-album-suggestions">
              {extraSuggestions.slice(0, 10).map((name) => {
                const isPicked = selectedAlbums.some(
                  (a) => a.toLowerCase() === name.toLowerCase(),
                )
                const alreadyIn = alreadySyncedSet.has(name.toLowerCase())
                return (
                  <button
                    key={name}
                    type="button"
                    className={`phone-album-pill ${isPicked ? 'is-active' : ''}`}
                    onClick={() => toggleAlbum(name)}
                  >
                    {isPicked ? '✓ ' : '+ '}
                    {name}
                    {alreadyIn ? ' (đã có)' : ''}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {singleVideo?.syncedPhoneAlbums?.length > 0 && (
          <label className="checkbox-row" style={{ fontSize: 12 }}>
            <input
              type="checkbox"
              checked={forceResync}
              onChange={(e) => setForceResync(e.target.checked)}
            />
            <span>
              Cho phép gửi lại vào Album đã đồng bộ trước đó ({singleVideo.syncedPhoneAlbums.join(', ')})
            </span>
          </label>
        )}

        {error && <div className="alert-error">{error}</div>}

        <footer className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving || (selectedAlbums.length === 0 && !albumInput.trim())}
            onClick={handleSubmit}
          >
            {saving
              ? 'Đang xếp hàng đợi...'
              : selectedAlbums.length > 0
                ? `Đưa vào ${selectedAlbums.length} Album đã chọn`
                : 'Đưa vào hàng đợi Album'}
          </button>
        </footer>
      </div>
    </div>
  )
}
