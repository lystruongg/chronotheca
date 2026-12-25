import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { formatDuration } from '../utils/format'
import { Icon } from './Icons'

export function MiniPlayer({ session, onExpand, onClose, onProgressSaved }) {
  const videoRef = useRef(null)
  const [playing, setPlaying] = useState(true)
  const [time, setTime] = useState(session.startTime || 0)
  const [duration, setDuration] = useState(session.video.duration || 0)

  const persist = () => {
    const el = videoRef.current
    if (!el) return
    api
      .saveProgress(session.video.id, {
        watchPosition: el.currentTime || 0,
        duration: Number.isFinite(el.duration) ? el.duration : duration,
      })
      .then(() => onProgressSaved?.())
      .catch(() => {})
  }

  useEffect(() => {
    return () => {
      // Save on unmount handled by buttons
    }
  }, [])

  const togglePlay = () => {
    const el = videoRef.current
    if (!el) return
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  return (
    <div className="mini-player" role="region" aria-label="Trình phát thu nhỏ">
      <div className="mini-player-video-wrap" onClick={togglePlay}>
        <video
          ref={videoRef}
          src={session.video.streamUrl}
          playsInline
          onLoadedMetadata={(e) => {
            const el = e.currentTarget
            if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration)
            if (session.startTime > 0.5) el.currentTime = session.startTime
            el.play().catch(() => setPlaying(false))
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false)
            persist()
          }}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        />
      </div>

      <div className="mini-player-bar">
        <div className="mini-player-title">
          <strong title={session.video.title}>{session.video.title}</strong>
          <span>
            {formatDuration(time)} / {formatDuration(duration)}
          </span>
        </div>
        <div className="mini-player-actions">
          <button type="button" onClick={togglePlay} title={playing ? 'Tạm dừng' : 'Phát'}>
            <Icon name={playing ? 'pause' : 'play'} size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              persist()
              onExpand(session.video.id)
            }}
            title="Mở rộng phòng chiếu"
          >
            <Icon name="maximize" size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              persist()
              onClose()
            }}
            title="Đóng trình phát"
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}
