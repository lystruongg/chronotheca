import { useMemo, useState } from 'react'
import { api } from '../api/client'
import { Icon } from './Icons'

const PRESETS = [
  { label: 'Tên - Tập 01', value: 'Tên chương trình - Tập {nn}' },
  { label: 'Tên - Phần 1', value: 'Tên chương trình - Phần {n}' },
  { label: '[Vietsub] Tên gốc', value: '[Vietsub] {name}' },
  { label: 'Ngày - Tên gốc', value: '{date} - {name}' },
]

function applyRenamePattern(pattern, video, seq, seriesOverride) {
  const dateStr = (video.recordedAt || video.createdAt || new Date().toISOString()).slice(0, 10)
  const effectiveSeries = seriesOverride || video.seriesName || ''
  return pattern
    .replace(/\{nnn\}/gi, String(seq).padStart(3, '0'))
    .replace(/\{nn\}/gi, String(seq).padStart(2, '0'))
    .replace(/\{n\}/gi, String(seq))
    .replace(/\{name\}/gi, video.title || '')
    .replace(/\{series\}/gi, effectiveSeries)
    .replace(/\{date\}/gi, dateStr)
    .replace(/\s+/g, ' ')
    .trim()
}

export function BatchRenameModal({ videos = [], onClose, onRenamed }) {
  const firstSeries = videos.find((v) => v.seriesName)?.seriesName || ''
  const [pattern, setPattern] = useState(
    firstSeries ? `${firstSeries} - Tập {nn}` : 'Tên chương trình - Tập {nn}',
  )
  const [startNumber, setStartNumber] = useState(1)
  const [seriesName, setSeriesName] = useState(firstSeries)
  const [writeToFile, setWriteToFile] = useState(true)
  const [syncFilename, setSyncFilename] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const previews = useMemo(
    () =>
      videos.map((v, idx) => ({
        id: v.id,
        oldTitle: v.title,
        newTitle: applyRenamePattern(pattern, v, startNumber + idx, seriesName.trim()),
      })),
    [pattern, videos, startNumber, seriesName],
  )

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!pattern.trim() || videos.length === 0) return
    setSaving(true)
    setError('')
    try {
      const res = await api.batchRenameVideos({
        videoIds: videos.map((v) => v.id),
        pattern: pattern.trim(),
        startNumber: Number(startNumber) || 1,
        seriesName: seriesName.trim(),
        writeToFile,
        syncFilename,
      })
      const msg =
        writeToFile || syncFilename
          ? `Đã đổi tên ${res.renamedCount} video và đồng bộ ${res.syncedFilesCount} tệp gốc`
          : `Đã đổi tên ${res.renamedCount} video`
      onRenamed?.(msg)
      onClose()
    } catch (err) {
      setError(err.message || 'Đổi tên hàng loạt thất bại')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" style={{ zIndex: 65 }} onClick={() => !saving && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Đổi tên hàng loạt theo mẫu ({videos.length} video)</h2>
            <p>
              Hỗ trợ biến <kbd>{'{nn}'}</kbd> (01, 02...), <kbd>{'{n}'}</kbd> (1, 2...),{' '}
              <kbd>{'{name}'}</kbd> (tên cũ), <kbd>{'{date}'}</kbd> (ngày)
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={saving}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <form className="stack-form" onSubmit={handleSubmit}>
          <div className="card-tags" style={{ marginTop: 0 }}>
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="sidebar-tag-pill"
                onClick={() => setPattern(p.value)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="meta-edit-grid">
            <label className="field-label">
              <span>Mẫu tên mới (Pattern)</span>
              <input
                type="text"
                className="text-input"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="Ví dụ: Running Man - Tập {nn}"
                autoFocus
              />
            </label>
            <div className="meta-edit-grid">
              <label className="field-label">
                <span>Bắt đầu từ số</span>
                <input
                  type="number"
                  min="0"
                  className="text-input"
                  value={startNumber}
                  onChange={(e) => setStartNumber(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
              <label className="field-label">
                <span>Gán Series (tùy chọn)</span>
                <input
                  type="text"
                  className="text-input"
                  value={seriesName}
                  onChange={(e) => setSeriesName(e.target.value)}
                  placeholder="vd: Soshi TamTam"
                />
              </label>
            </div>
          </div>

          <div className="rename-preview-box">
            <div className="section-mini-title">Xem trước kết quả ({previews.length} video)</div>
            <div className="rename-preview-list">
              {previews.map((item) => (
                <div key={item.id} className="rename-preview-row">
                  <span className="rename-old truncate" title={item.oldTitle}>
                    {item.oldTitle}
                  </span>
                  <span className="rename-arrow">→</span>
                  <strong className="rename-new truncate" title={item.newTitle}>
                    {item.newTitle || '(trống)'}
                  </strong>
                </div>
              ))}
            </div>
          </div>

          <div className="file-sync-box">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={writeToFile}
                onChange={(e) => setWriteToFile(e.target.checked)}
              />
              <span>Ghi tiêu đề mới vào metadata tệp gốc</span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={syncFilename}
                onChange={(e) => setSyncFilename(e.target.checked)}
              />
              <span>Đổi tên trực tiếp tệp gốc trên máy theo mẫu mới</span>
            </label>
          </div>

          {error && <div className="alert-error">{error}</div>}

          <footer className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !pattern.trim()}>
              {saving ? 'Đang đổi tên & ghi tệp...' : `Áp dụng cho ${videos.length} video`}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}
