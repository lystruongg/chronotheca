import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

export function OnlineLookupPanel({
  initialQuery = '',
  lookupType = 'video',
  coverOnlyMode = false,
  onApply,
  onClose,
}) {
  const [query, setQuery] = useState(initialQuery)
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState('')
  const [applyingId, setApplyingId] = useState('')

  const runSearch = async (qStr) => {
    const clean = (qStr ?? query).trim()
    if (!clean) return
    setLoading(true)
    setError('')
    setSearched(true)
    try {
      const data = await api.searchOnline(clean, { type: lookupType })
      setResults(data.results || [])
    } catch (err) {
      setError(err.message || 'Không thể kết nối nguồn tra cứu online')
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const clean = initialQuery.trim()
    if (!clean) return
    let cancelled = false
    api
      .searchOnline(clean, { type: lookupType })
      .then((data) => {
        if (cancelled) return
        setResults(data.results || [])
        setSearched(true)
      })
      .catch((err) => {
        if (cancelled) return
        setError(err.message || 'Không thể kết nối nguồn tra cứu online')
        setSearched(true)
      })
    return () => {
      cancelled = true
    }
  }, [initialQuery, lookupType])

  const handlePick = async (item, coverOnly = false) => {
    setApplyingId(item.id)
    try {
      await onApply?.(item, { coverOnly })
    } finally {
      setApplyingId('')
    }
  }

  const visibleResults = coverOnlyMode ? results.filter((r) => r.imageUrl) : results

  return (
    <div className="online-lookup-panel">
      <div className="online-lookup-head">
        <span className="online-lookup-title">
          <Icon name="sparkles" size={14} />
          {coverOnlyMode
            ? 'Tìm ảnh bìa online (Wikipedia, TVMaze, iTunes)'
            : 'Tra cứu thông tin & ảnh bìa online (hoặc dán link YouTube)'}
        </span>
        {onClose && (
          <button type="button" className="icon-btn-xs" onClick={onClose} aria-label="Đóng">
            <Icon name="close" size={13} />
          </button>
        )}
      </div>

      <div className="online-lookup-bar">
        <input
          type="text"
          className="text-input"
          placeholder="Nhập tên phim, show, nhóm nhạc hoặc dán link YouTube..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              runSearch(query)
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={loading || !query.trim()}
          onClick={() => runSearch(query)}
        >
          <Icon name="search" size={14} />
          {loading ? 'Đang tìm...' : 'Tìm'}
        </button>
      </div>

      {error && <div className="alert-error" style={{ padding: '7px 10px', fontSize: 12 }}>{error}</div>}

      <div className="online-lookup-list">
        {loading && !searched ? (
          <p className="muted-note" style={{ textAlign: 'center', padding: 12 }}>
            Đang tra cứu Wikipedia, TVMaze, iTunes...
          </p>
        ) : visibleResults.length === 0 ? (
          searched && !loading ? (
            <p className="muted-note" style={{ textAlign: 'center', padding: 12 }}>
              Không tìm thấy kết quả phù hợp — thử rút gọn từ khóa tiếng Việt/Anh hoặc dán link YouTube.
            </p>
          ) : (
            <p className="muted-note" style={{ textAlign: 'center', padding: 12 }}>
              Nhập từ khóa và bấm <strong>Tìm</strong> để lấy mô tả, tác giả, năm phát hành &amp; ảnh bìa tự động.
            </p>
          )
        ) : (
          visibleResults.map((item) => (
            <div key={item.id} className="online-result-card">
              <div className="online-result-thumb">
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.title} loading="lazy" />
                ) : (
                  <Icon name="film" size={18} />
                )}
              </div>
              <div className="online-result-info">
                <div className="online-result-top">
                  <strong className="truncate">{item.title}</strong>
                  <span className="online-source-pill">{item.source}</span>
                  {item.year && <span className="online-year-pill">{item.year}</span>}
                </div>
                {item.author && <div className="online-result-author truncate">{item.author}</div>}
                {item.description && <p className="online-result-desc">{item.description}</p>}
              </div>
              <div className="online-result-actions">
                {coverOnlyMode ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={applyingId === item.id}
                    onClick={() => handlePick(item, true)}
                  >
                    {applyingId === item.id ? 'Đang tải...' : 'Dùng bìa'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      disabled={applyingId === item.id}
                      onClick={() => handlePick(item, false)}
                      title="Điền mô tả, tác giả, năm & tải ảnh bìa"
                    >
                      {applyingId === item.id ? '...' : 'Áp dụng'}
                    </button>
                    {item.imageUrl && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={applyingId === item.id}
                        onClick={() => handlePick(item, true)}
                        title="Chỉ tải ảnh bìa, giữ nguyên nội dung chữ"
                      >
                        Chỉ bìa
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
