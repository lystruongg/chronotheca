/**
 * Computes a fast SHA-256 hash of the first 64KB of a browser File object (<2ms)
 * so the backend can verify an exact match on local disk (Downloads/Videos/Desktop)
 * and link the original file directly without copying.
 */
export async function computeBrowserHeadHash(file, byteLimit = 65536) {
  if (!file || typeof crypto === 'undefined' || !crypto.subtle) return ''
  try {
    const slice = file.slice(0, Math.min(byteLimit, file.size))
    const buffer = await slice.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return ''
  }
}

/**
 * Extracts duration, resolution, main thumbnail, and storyboard preview frames
 * directly in the browser using HTML5 <video> + <canvas>.
 * Works for both local File objects (before/after upload) and streamed video URLs.
 */
export async function extractVideoAssets(source, { frameCount = 6, maxWidth = 480 } = {}) {
  const isFile = source instanceof Blob
  const objectUrl = isFile ? URL.createObjectURL(source) : source
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.crossOrigin = 'anonymous'

  const cleanup = () => {
    video.pause()
    video.removeAttribute('src')
    video.load()
    if (isFile) {
      URL.revokeObjectURL(objectUrl)
    }
  }

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Hết thời gian đọc metadata video')), 15000)
      video.onloadedmetadata = () => {
        clearTimeout(timer)
        resolve()
      }
      video.onerror = () => {
        clearTimeout(timer)
        reject(new Error('Trình duyệt không thể giải mã định dạng video này'))
      }
      video.src = objectUrl
    })

    const width = video.videoWidth || 0
    const height = video.videoHeight || 0
    let duration = Number.isFinite(video.duration) ? video.duration : 0

    // Workaround for some WebM files whose duration reports Infinity until seeking
    if (!Number.isFinite(duration) || duration <= 0) {
      await seekTo(video, 1e6).catch(() => {})
      if (Number.isFinite(video.duration) && video.duration > 0) {
        duration = video.duration
      } else if (video.currentTime > 0) {
        duration = video.currentTime
      }
      await seekTo(video, 0).catch(() => {})
    }

    if (width === 0 || height === 0) {
      return { duration, width, height, thumbnailDataUrl: null, previewFramesDataUrls: [] }
    }

    const canvas = document.createElement('canvas')
    const scale = Math.min(1, maxWidth / width)
    canvas.width = Math.max(2, Math.round(width * scale))
    canvas.height = Math.max(2, Math.round(height * scale))
    const ctx = canvas.getContext('2d')

    const captureAt = async (timeSec, quality = 0.78) => {
      await seekTo(video, Math.max(0, Math.min(timeSec, Math.max(0, duration - 0.1))))
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/jpeg', quality)
    }

    const previewFramesDataUrls = []
    if (duration > 0.5) {
      const steps = Math.max(2, Math.min(frameCount, 8))
      for (let i = 0; i < steps; i += 1) {
        const fraction = (i + 0.5) / steps
        try {
          const frame = await captureAt(duration * fraction, 0.72)
          previewFramesDataUrls.push(frame)
        } catch {
          // Skip individual frame seek errors
        }
      }
    } else {
      try {
        const single = await captureAt(0, 0.8)
        previewFramesDataUrls.push(single)
      } catch {
        // Ignore
      }
    }

    const thumbnailDataUrl =
      previewFramesDataUrls[Math.floor(previewFramesDataUrls.length * 0.25)] ||
      previewFramesDataUrls[0] ||
      null

    return {
      duration,
      width,
      height,
      thumbnailDataUrl,
      previewFramesDataUrls,
    }
  } finally {
    cleanup()
  }
}

function seekTo(video, timeSec) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      video.onseeked = null
      resolve()
    }, 3500)

    const onSeeked = () => {
      clearTimeout(timeout)
      video.onseeked = null
      resolve()
    }

    const onError = () => {
      clearTimeout(timeout)
      video.onseeked = null
      reject(new Error('Seek failed'))
    }

    video.onseeked = onSeeked
    video.onerror = onError
    try {
      video.currentTime = timeSec
    } catch {
      clearTimeout(timeout)
      resolve()
    }
  })
}
