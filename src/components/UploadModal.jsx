import { useRef, useState } from 'react'
import { api } from '../api/client'
import { formatFileSize } from '../utils/format'
import { extractVideoAssets } from '../utils/videoAnalyzer'
import { Icon } from './Icons'

export function UploadModal({ activeCollection = null, onClose, onCompleted }) {
  const inputRef = useRef(null)
  const [dragging, setDragging] = useState(false)
  const [jobs, setJobs] = useState([])
  const [uploading, setUploading] = useState(false)

  const enqueueFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(
      (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|ogv)$/i.test(f.name),
    )
    if (files.length === 0) return

    const newJobs = files.map((file, i) => ({
      id: `${Date.now()}-${i}-${file.name}`,
      file,
      status: 'queued',
      progress: 0,
      message: 'Đang chờ...',
    }))

    setJobs((prev) => [...prev, ...newJobs])
    setUploading(true)

    let uploadedAny = false
    for (const job of newJobs) {
      const updateJob = (patch) =>
        setJobs((prev) => prev.map((item) => (item.id === job.id ? { ...item, ...patch } : item)))

      try {
        updateJob({ status: 'uploading', progress: 0, message: 'Đang tải video lên máy chủ...' })
        const result = await api.uploadVideoFile(job.file, {
          onProgress: (pct) => updateJob({ progress: pct }),
        })

        if (activeCollection && result.video?.id) {
          await api.addVideoToCollection(activeCollection.id, result.video.id).catch(() => {})
          uploadedAny = true
        }

        if (result.duplicate) {
          updateJob({
            status: 'duplicate',
            progress: 100,
            message: activeCollection
              ? `Video đã tồn tại — đã gắn vào "${activeCollection.name}"`
              : 'Video đã tồn tại (bỏ qua trùng lặp)',
          })
          continue
        }

        uploadedAny = true
        updateJob({ status: 'analyzing', progress: 100, message: 'Đang trích xuất ảnh bìa & storyboard...' })
        try {
          const assets = await extractVideoAssets(job.file)
          await api.saveAssets(result.video.id, assets)
        } catch {
          // Non-fatal if browser cannot decode exotic codecs
        }

        updateJob({
          status: 'done',
          progress: 100,
          message: activeCollection
            ? `Đã lưu & thêm vào "${activeCollection.name}"`
            : 'Đã lưu vào kho Chronotheca',
        })
      } catch (err) {
        updateJob({ status: 'error', message: err.message || 'Lỗi tải lên' })
      }
    }

    setUploading(false)
    if (uploadedAny) {
      onCompleted?.()
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => !uploading && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2>Tải video lên kho Chronotheca</h2>
            <p>
              Hỗ trợ MP4, WebM, MOV, MKV • Tự đoán Loại hình, tạo ảnh bìa &amp; kiểm tra trùng lặp
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={uploading}>
            <Icon name="close" size={18} />
          </button>
        </header>

        {activeCollection && (
          <div className="alert-success" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="col-dot" style={{ background: activeCollection.color }} />
            <span>
              Mọi video tải lên lúc này sẽ tự động được thêm vào bộ sưu tập{' '}
              <strong>{activeCollection.name}</strong>.
            </span>
          </div>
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
            <Icon name="upload" size={28} />
          </div>
          <strong>Kéo thả video vào đây hoặc nhấn để chọn tệp</strong>
          <span>Lưu bản sao vào kho cục bộ; muốn giữ nguyên tệp gốc không nhân đôi dung lượng hãy dùng Quét thư mục máy</span>
        </div>

        {jobs.length > 0 && (
          <div className="upload-job-list">
            {jobs.map((job) => (
              <div key={job.id} className={`upload-job is-${job.status}`}>
                <div className="upload-job-top">
                  <span className="upload-job-name" title={job.file.name}>
                    {job.file.name}
                  </span>
                  <span className="upload-job-size">{formatFileSize(job.file.size)}</span>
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
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={uploading}>
            {uploading ? 'Đang xử lý...' : 'Đóng'}
          </button>
        </footer>
      </div>
    </div>
  )
}
