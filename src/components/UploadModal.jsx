import { useRef, useState } from 'react'
import { api } from '../api/client'
import { formatFileSize } from '../utils/format'
import { computeBrowserHeadHash, extractVideoAssets } from '../utils/videoAnalyzer'
import { Icon } from './Icons'

export function UploadModal({
  activeCollection = null,
  collections = [],
  isRemoteClient = false,
  onClose,
  onCompleted,
}) {
  const inputRef = useRef(null)
  const [targetCollectionId, setTargetCollectionId] = useState(activeCollection?.id || '')
  const [dragging, setDragging] = useState(false)
  const [jobs, setJobs] = useState([])
  const [busy, setBusy] = useState(false)

  const selectedCol = collections.find((c) => c.id === targetCollectionId) || activeCollection || null

  const handleNativePick = async () => {
    setBusy(true)
    try {
      const res = await api.pickNativeVideoFiles({
        collectionId: targetCollectionId || '',
      })
      if (res.cancelled) return

      const summaryJobs = (res.videos || []).map((v, i) => ({
        id: `native-${Date.now()}-${i}`,
        name: v.filename,
        size: v.fileSize,
        status: 'done',
        progress: 100,
        message: `Đã liên kết trực tiếp tại: ${v.storagePath} (không sao chép)`,
      }))
      setJobs((prev) => [...prev, ...summaryJobs])
      if ((res.added || 0) + (res.upgraded || 0) > 0 || targetCollectionId) {
        onCompleted?.()
      }
    } catch (err) {
      setJobs((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          name: 'Hộp thoại chọn tệp',
          size: 0,
          status: 'error',
          progress: 0,
          message: err.message || 'Không thể mở hộp thoại chọn tệp',
        },
      ])
    } finally {
      setBusy(false)
    }
  }

  const enqueueFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(
      (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|ogv|3gp)$/i.test(f.name),
    )
    if (files.length === 0) return

    const newJobs = files.map((file, i) => ({
      id: `${Date.now()}-${i}-${file.name}`,
      file,
      name: file.name,
      size: file.size,
      status: 'queued',
      progress: 0,
      message: isRemoteClient ? 'Đang chờ gửi qua Wi-Fi...' : 'Đang định vị tệp gốc trên máy tính...',
    }))

    setJobs((prev) => [...prev, ...newJobs])
    setBusy(true)

    let changedAny = false
    for (const job of newJobs) {
      const updateJob = (patch) =>
        setJobs((prev) => prev.map((item) => (item.id === job.id ? { ...item, ...patch } : item)))

      try {
        // On Mobile / Remote LAN client: stream video directly into laptop's target collection folder!
        if (isRemoteClient) {
          updateJob({ status: 'uploading', progress: 5, message: 'Đang tải lên laptop qua Wi-Fi...' })
          const uploaded = await api.uploadVideoFile(job.file, {
            collectionId: targetCollectionId || '',
            onProgress: (pct) => updateJob({ progress: Math.min(92, pct) }),
          })
          changedAny = true
          if (!uploaded.duplicate && uploaded.video?.id) {
            updateJob({ status: 'analyzing', progress: 95, message: 'Đang tạo ảnh bìa...' })
            const assets = await extractVideoAssets(job.file).catch(() => null)
            if (assets) await api.saveAssets(uploaded.video.id, assets).catch(() => {})
          }
          updateJob({
            status: 'done',
            progress: 100,
            message: uploaded.duplicate
              ? 'Video này đã có sẵn trong kho'
              : uploaded.savedToFolder
                ? `Đã lưu thẳng vào ${uploaded.savedToFolder}`
                : 'Đã lưu vào kho Chronotheca',
          })
          continue
        }

        // On Desktop: zero-copy resolve back to real file on disk
        const headHash = await computeBrowserHeadHash(job.file)
        const resolved = await api.resolveLocalVideo({
          filename: job.file.name,
          fileSize: job.file.size,
          headHash,
          collectionId: targetCollectionId || '',
        })

        if (resolved.resolved && resolved.video) {
          changedAny = true
          if (!resolved.duplicate) {
            updateJob({
              status: 'analyzing',
              progress: 80,
              message: `Đã định vị tại ${resolved.linkedPath} — đang tạo ảnh bìa...`,
            })
            const assets = await extractVideoAssets(job.file).catch(() => null)
            if (assets) {
              await api.saveAssets(resolved.video.id, assets).catch(() => {})
            }
          }
          updateJob({
            status: 'done',
            progress: 100,
            message: resolved.upgraded
              ? `Đã chuyển sang liên kết tệp gốc: ${resolved.linkedPath}`
              : `Liên kết trực tiếp (không sao chép): ${resolved.linkedPath}`,
          })
          continue
        }

        updateJob({
          status: 'unmatched',
          progress: 0,
          message:
            'Không tự tìm thấy đường dẫn gốc (nằm ngoài Downloads/Videos/Desktop). Hãy dùng nút "Chọn tệp trực tiếp từ máy" ở trên để liên kết không sao chép.',
        })
      } catch (err) {
        updateJob({ status: 'error', message: err.message || 'Lỗi xử lý tệp' })
      }
    }

    setBusy(false)
    if (changedAny) {
      onCompleted?.()
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>{isRemoteClient ? 'Gửi video từ điện thoại vào kho' : 'Nhập video từ máy tính'}</h2>
            <p>
              {isRemoteClient
                ? 'Chọn Bộ sưu tập đích — clip sẽ được gửi qua Wi-Fi lưu thẳng vào thư mục gốc của bộ đó trên laptop'
                : 'Liên kết trực tiếp tới tệp gốc (Downloads, Videos, ổ G:...) — không sao chép thừa vào ổ C'}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy}>
            <Icon name="close" size={18} />
          </button>
        </header>

        {collections.length > 0 && (
          <label className="field-label">
            <span>Bộ sưu tập đích</span>
            <select
              className="text-input"
              value={targetCollectionId}
              onChange={(e) => setTargetCollectionId(e.target.value)}
              disabled={busy}
            >
              <option value="">Không gắn bộ sưu tập (Thư viện chung)</option>
              {collections.map((col) => (
                <option key={col.id} value={col.id}>
                  {col.name}
                  {col.linkedFolderPath && !col.isVolumeOffline ? ` — 📁 ${col.linkedFolderPath}` : ''}
                </option>
              ))}
            </select>
          </label>
        )}

        {isRemoteClient && selectedCol?.linkedFolderPath && !selectedCol?.isVolumeOffline && (
          <div className="alert-success" style={{ fontSize: 12 }}>
            Tệp gửi từ điện thoại sẽ lưu thẳng vào <code>{selectedCol.linkedFolderPath}</code> (không tốn ổ C).
          </div>
        )}

        {!isRemoteClient && (
          <button
            type="button"
            className="btn btn-primary full-width"
            style={{ height: 46, fontSize: 14 }}
            onClick={handleNativePick}
            disabled={busy}
          >
            <Icon name="folderOpen" size={18} />
            {busy ? 'Đang mở hộp thoại chọn tệp...' : 'Chọn tệp video trực tiếp từ máy tính (Khuyên dùng)'}
          </button>
        )}

        <div
          className={`dropzone ${dragging ? 'is-dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            enqueueFiles(e.dataTransfer.files)
          }}
          onClick={() => inputRef.current?.click()}
        >
          <input
            ref={inputRef}
            type="file"
            accept="video/*,.mp4,.webm,.mov,.m4v,.mkv,.ogv"
            multiple
            hidden
            onChange={(e) => {
              enqueueFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <div className="dropzone-icon">
            <Icon name="upload" size={24} />
          </div>
          <strong>
            {isRemoteClient
              ? 'Chạm vào đây để chọn video từ Thư viện Ảnh / Tệp trên điện thoại'
              : 'Hoặc kéo thả video từ Downloads / Videos / Desktop vào đây'}
          </strong>
          <span>
            {isRemoteClient
              ? 'Truyền trực tiếp qua mạng Wi-Fi nội bộ — giữ nguyên chất lượng gốc'
              : 'Hệ thống tự định vị đường dẫn gốc và liên kết trực tiếp — không nhân đôi dung lượng'}
          </span>
        </div>

        {jobs.length > 0 && (
          <div className="upload-job-list">
            {jobs.map((job) => (
              <div key={job.id} className={`upload-job is-${job.status}`}>
                <div className="upload-job-top">
                  <span className="upload-job-name" title={job.name}>
                    {job.name}
                  </span>
                  {job.size > 0 && (
                    <span className="upload-job-size">{formatFileSize(job.size)}</span>
                  )}
                </div>
                <div className="upload-job-bar">
                  <div className="upload-job-bar-fill" style={{ width: `${job.progress}%` }} />
                </div>
                <div className="upload-job-msg">{job.message}</div>
              </div>
            ))}
          </div>
        )}

        <footer className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {busy ? 'Đang xử lý...' : 'Đóng'}
          </button>
        </footer>
      </div>
    </div>
  )
}
