import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { formatDateShort } from '../utils/format'
import { Icon } from './Icons'

export function FolderScannerModal({ onClose, onScanned }) {
  const [folderPath, setFolderPath] = useState('')
  const [autoCreateCollection, setAutoCreateCollection] = useState(true)
  const [folders, setFolders] = useState([])
  const [scanning, setScanning] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .listFolders()
      .then((data) => setFolders(data.folders || []))
      .catch(() => {})
  }, [])

  const runScan = async (targetPath) => {
    const clean = (targetPath || folderPath).trim()
    if (!clean) return
    setScanning(true)
    setError('')
    setResult(null)
    try {
      const res = await api.scanFolder(clean, { autoCreateCollection })
      setResult(res)
      setFolders(res.folders || [])
      setFolderPath('')
      onScanned?.()
    } catch (err) {
      setError(err.message || 'Không thể quét thư mục')
    } finally {
      setScanning(false)
    }
  }

  const removeFolder = async (id) => {
    await api.deleteFolder(id)
    setFolders((prev) => prev.filter((f) => f.id !== id))
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Quét thư mục cục bộ</h2>
            <p>Liên kết trực tiếp video trên máy/NAS &amp; tự nhận diện Loại hình (MV, Teaser, Gameshow, Show...)</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault()
            runScan(folderPath)
          }}
        >
          <div className="folder-form">
            <input
              type="text"
              className="text-input"
              placeholder="Ví dụ: D:\Videos\Girls' Generation"
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              disabled={scanning}
            />
            <button type="submit" className="btn btn-primary" disabled={scanning || !folderPath.trim()}>
              <Icon name="folder" size={16} />
              {scanning ? 'Đang quét...' : 'Quét thư mục'}
            </button>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={autoCreateCollection}
              onChange={(e) => setAutoCreateCollection(e.target.checked)}
            />
            <span>
              Tự động tạo/gán vào <strong>Bộ sưu tập theo tên thư mục gốc</strong> (vd: thư mục{' '}
              <code>Girls&apos; Generation</code> → Bộ sưu tập <em>Girls&apos; Generation</em>) và tự phân loại theo tên file / thư mục con
            </span>
          </label>
        </form>

        {error && <div className="alert-error">{error}</div>}

        {result && (
          <div className="alert-success">
            Đã quét <strong>{result.folderPath}</strong>: tìm thấy {result.totalFound} video, thêm mới{' '}
            <strong>{result.added}</strong>, bỏ qua {result.skipped} trùng lặp
            {result.collection ? `, đã gom vào bộ sưu tập "${result.collection.name}"` : ''}
            {result.subtitlesImported > 0 ? `, tự gắn ${result.subtitlesImported} phụ đề` : ''}.
          </div>
        )}

        <div className="folder-list">
          <div className="section-mini-title">Thư mục đã liên kết ({folders.length})</div>
          {folders.length === 0 ? (
            <p className="muted-note">
              Chưa có thư mục nào. Hệ thống tự nhận phụ đề .srt / .vtt cùng tên đặt cạnh tệp video.
            </p>
          ) : (
            folders.map((folder) => (
              <div key={folder.id} className="folder-item">
                <div className="folder-item-meta">
                  <strong>{folder.folder_path}</strong>
                  <span>
                    {folder.video_count} video • Quét lần cuối: {formatDateShort(folder.last_scanned_at)}
                  </span>
                </div>
                <div className="folder-item-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => runScan(folder.folder_path)}
                    disabled={scanning}
                  >
                    <Icon name="refresh" size={14} /> Quét lại
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="Gỡ khỏi danh sách"
                    onClick={() => removeFolder(folder.id)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
