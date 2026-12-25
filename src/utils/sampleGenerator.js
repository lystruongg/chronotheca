/**
 * Synthesizes a real playable WebM demo clip in the browser using Canvas + Web Audio + MediaRecorder
 * so users can immediately experience Chronotheca's player, timeline, hover scrubbing, and bookmarks.
 */
const SAMPLE_PRESETS = [
  {
    title: 'Hoàng Hôn Hồng Phấn — Thước phim mẫu',
    description: 'Thước phim chuyển động thời gian mang sắc pastel rose dịu nhẹ cùng âm thanh ambient.',
    palette: ['#281621', '#7d3b56', '#e48ea6', '#fbd0de'],
    accent: '#f7c5d4',
    freq: 220,
    tag: 'Pastel Rose',
  },
  {
    title: 'Nhịp Đêm Đô Thị 2026 — Lưu trữ thử nghiệm',
    description: 'Chuỗi hình học ánh sáng mô phỏng chuyển động thời gian trong thành phố về đêm.',
    palette: ['#18101c', '#4a2545', '#b899e8', '#f3c6d6'],
    accent: '#e2c4f9',
    freq: 261.63,
    tag: 'Đô thị',
  },
  {
    title: 'Ký Ức Phim Nhựa 35mm — Chronotheca Reel',
    description: 'Bản ghi lưu trữ dạng cuộn phim cổ điển với bộ đếm timecode trực tiếp.',
    palette: ['#241517', '#6c343d', '#f2a694', '#fde2d9'],
    accent: '#f9c5b8',
    freq: 196,
    tag: 'Lưu trữ',
  },
]

export async function generateSampleVideo(presetIndex = 0, durationMs = 5500) {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ tạo video mẫu (MediaRecorder)')
  }

  const preset = SAMPLE_PRESETS[presetIndex % SAMPLE_PRESETS.length]
  const width = 960
  const height = 540
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')

  const canvasStream = canvas.captureStream(30)
  const tracks = [...canvasStream.getVideoTracks()]

  let audioCtx = null
  try {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext
    if (AudioContextCtor) {
      audioCtx = new AudioContextCtor()
      const dest = audioCtx.createMediaStreamDestination()
      const osc1 = audioCtx.createOscillator()
      const osc2 = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc1.type = 'sine'
      osc2.type = 'triangle'
      osc1.frequency.value = preset.freq
      osc2.frequency.value = preset.freq * 1.5
      gain.gain.value = 0.04
      osc1.connect(gain)
      osc2.connect(gain)
      gain.connect(dest)
      osc1.start()
      osc2.start()
      tracks.push(...dest.stream.getAudioTracks())
    }
  } catch {
    // Silent fallback if audio context is blocked
  }

  const combined = new MediaStream(tracks)
  const mimeCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''

  const recorder = new MediaRecorder(combined, mimeType ? { mimeType, videoBitsPerSecond: 1_800_000 } : undefined)
  const chunks = []
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data)
  }

  const done = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
      const slug = `chronotheca-sample-${Date.now()}.webm`
      const file = new File([blob], slug, {
        type: 'video/webm',
        lastModified: Date.now() - presetIndex * 86400 * 1000 * 18,
      })
      resolve({ file, preset })
    }
    recorder.onerror = () => reject(new Error('Không thể ghi video mẫu'))
  })

  recorder.start(200)
  const start = performance.now()

  const drawFrame = (now) => {
    const elapsed = now - start
    const progress = Math.min(1, elapsed / durationMs)
    const t = elapsed / 1000

    const grad = ctx.createLinearGradient(0, 0, width, height)
    grad.addColorStop(0, preset.palette[0])
    grad.addColorStop(0.55, preset.palette[1])
    grad.addColorStop(1, preset.palette[2])
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, width, height)

    // Animated cinema orbs & horizon waves
    for (let i = 0; i < 6; i += 1) {
      const angle = t * (0.5 + i * 0.14) + i * 1.1
      const cx = width * (0.2 + 0.6 * ((Math.sin(angle) + 1) / 2))
      const cy = height * (0.25 + 0.48 * ((Math.cos(angle * 0.8) + 1) / 2))
      const r = 70 + i * 26
      const rad = ctx.createRadialGradient(cx, cy, 4, cx, cy, r)
      rad.addColorStop(0, `${preset.palette[3]}55`)
      rad.addColorStop(1, `${preset.palette[3]}00`)
      ctx.fillStyle = rad
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fill()
    }

    // Film perforation rails
    ctx.fillStyle = 'rgba(0,0,0,0.42)'
    ctx.fillRect(0, 0, width, 44)
    ctx.fillRect(0, height - 44, width, 44)
    ctx.fillStyle = 'rgba(255,255,255,0.18)'
    const offset = (elapsed * 0.08) % 48
    for (let x = -48; x < width + 48; x += 48) {
      ctx.fillRect(x + offset, 12, 22, 16)
      ctx.fillRect(x + offset, height - 28, 22, 16)
    }

    // Center typography & live timecode
    ctx.fillStyle = 'rgba(10,11,14,0.48)'
    ctx.fillRect(72, height / 2 - 74, width - 144, 148)
    ctx.strokeStyle = `${preset.accent}88`
    ctx.lineWidth = 1.5
    ctx.strokeRect(72, height / 2 - 74, width - 144, 148)

    ctx.fillStyle = preset.accent
    ctx.font = '600 15px monospace'
    ctx.fillText('CHRONOTHECA ARCHIVE REEL', 104, height / 2 - 36)

    ctx.fillStyle = '#f8fafc'
    ctx.font = '700 30px system-ui, sans-serif'
    ctx.fillText(preset.title, 104, height / 2 + 6)

    const sec = Math.floor(t)
    const ms = Math.floor((t - sec) * 100)
    const tc = `TC 00:00:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}  •  960×540  •  30 FPS`
    ctx.fillStyle = '#cbd5e1'
    ctx.font = '500 16px monospace'
    ctx.fillText(tc, 104, height / 2 + 44)

    // Progress bar
    ctx.fillStyle = 'rgba(255,255,255,0.2)'
    ctx.fillRect(104, height / 2 + 58, width - 208, 4)
    ctx.fillStyle = preset.accent
    ctx.fillRect(104, height / 2 + 58, (width - 208) * progress, 4)

    if (elapsed < durationMs) {
      requestAnimationFrame(drawFrame)
    } else {
      recorder.stop()
      for (const tr of combined.getTracks()) tr.stop()
      if (audioCtx) audioCtx.close().catch(() => {})
    }
  }

  requestAnimationFrame(drawFrame)
  return done
}
