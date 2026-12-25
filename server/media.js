import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { SUBTITLES_DIR, THUMBS_DIR } from './db.js'
import { srtToVtt } from './srtToVtt.js'

const execFileAsync = promisify(execFile)

export const VIDEO_EXTENSIONS = new Map([
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mov', 'video/quicktime'],
  ['.ogv', 'video/ogg'],
  ['.mkv', 'video/x-matroska'],
  ['.avi', 'video/x-msvideo'],
])

export function getMimeType(filename, fallback = 'video/mp4') {
  const ext = path.extname(filename || '').toLowerCase()
  return VIDEO_EXTENSIONS.get(ext) || fallback
}

export function sanitizeFilename(name) {
  const base = path.basename(name || 'video.mp4')
  const stripped = Array.from(base)
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('')
  return stripped.trim() || 'video.mp4'
}

export function titleFromFilename(filename) {
  const ext = path.extname(filename || '')
  const raw = path.basename(filename || 'Untitled Video', ext)
  return raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled Video'
}

/**
 * Computes a fast partial SHA-256 fingerprint using file size + head/middle/tail chunks.
 * Fast even on multi-gigabyte video files while reliably identifying duplicates.
 */
export async function computeFastFileHash(filePath) {
  const stat = await fsp.stat(filePath)
  const chunkSize = 64 * 1024
  const hash = crypto.createHash('sha256')
  hash.update(String(stat.size))

  if (stat.size === 0) {
    return hash.digest('hex')
  }

  const handle = await fsp.open(filePath, 'r')
  try {
    const offsets =
      stat.size <= chunkSize * 3
        ? [0]
        : [0, Math.floor(stat.size / 2 - chunkSize / 2), Math.max(0, stat.size - chunkSize)]

    const readLen = stat.size <= chunkSize * 3 ? stat.size : chunkSize
    const buf = Buffer.allocUnsafe(readLen)

    for (const offset of offsets) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(readLen, stat.size - offset), offset)
      if (bytesRead > 0) {
        hash.update(buf.subarray(0, bytesRead))
      }
    }
  } finally {
    await handle.close()
  }

  return hash.digest('hex')
}

let cachedToolsStatus = null

export async function detectMediaTools() {
  if (cachedToolsStatus) return cachedToolsStatus
  const check = async (cmd) => {
    try {
      await execFileAsync(cmd, ['-version'], { timeout: 2500 })
      return true
    } catch {
      return false
    }
  }

  const [ffmpeg, ffprobe] = await Promise.all([check('ffmpeg'), check('ffprobe')])
  cachedToolsStatus = { ffmpeg, ffprobe }
  return cachedToolsStatus
}

export async function probeVideoFile(filePath) {
  const tools = await detectMediaTools()
  if (!tools.ffprobe) return null

  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 10000 },
    )
    const info = JSON.parse(stdout)
    const videoStream = (info.streams || []).find((s) => s.codec_type === 'video')
    const duration = Number(info.format?.duration || videoStream?.duration || 0) || 0
    const width = Number(videoStream?.width || 0) || 0
    const height = Number(videoStream?.height || 0) || 0
    const codec = videoStream?.codec_name || ''
    const creationTime = info.format?.tags?.creation_time || videoStream?.tags?.creation_time || null
    return { duration, width, height, codec, creationTime }
  } catch {
    return null
  }
}

export async function generateFfmpegThumbnail(filePath, videoId, duration = 0) {
  const tools = await detectMediaTools()
  if (!tools.ffmpeg) return null

  const outName = `${videoId}-thumb.jpg`
  const outPath = path.join(THUMBS_DIR, outName)
  const seekSec = duration > 4 ? Math.min(duration * 0.2, 30) : 0.5

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-ss',
        String(seekSec.toFixed(2)),
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        '-q:v',
        '4',
        outPath,
      ],
      { timeout: 15000 },
    )
    if (fs.existsSync(outPath)) {
      return outName
    }
  } catch {
    // Graceful fallback to browser-side thumbnail extraction
  }
  return null
}

/**
 * Saves a base64 JPEG/WebP/PNG data URL to the thumbnails directory.
 */
export async function saveDataUrlImage(dataUrl, baseFilename) {
  if (typeof dataUrl !== 'string') return null
  const match = dataUrl.match(/^data:image\/(jpeg|jpg|webp|png);base64,([A-Za-z0-9+/=]+)$/)
  if (!match) return null

  const ext = match[1] === 'png' ? '.png' : match[1] === 'webp' ? '.webp' : '.jpg'
  const buffer = Buffer.from(match[2], 'base64')
  // Guard against overly huge payloads per thumbnail (>2MB)
  if (buffer.length > 2 * 1024 * 1024) return null

  const filename = `${baseFilename}${ext}`
  const target = path.join(THUMBS_DIR, filename)
  await fsp.writeFile(target, buffer)
  return filename
}

/**
 * Recursively walks a local folder and returns supported video files.
 */
export async function walkVideoFolder(rootDir, maxDepth = 6) {
  const results = []

  async function walk(currentDir, depth) {
    if (depth > maxDepth) return
    let entries
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const fullPath = path.join(currentDir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1)
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase()
        if (VIDEO_EXTENSIONS.has(ext)) {
          results.push(fullPath)
        }
      }
    }
  }

  await walk(rootDir, 0)
  return results
}

/**
 * Finds sidecar .vtt or .srt subtitles next to a linked video file and imports them.
 */
export async function importSidecarSubtitles(videoPath, videoId) {
  const dir = path.dirname(videoPath)
  const ext = path.extname(videoPath)
  const stem = path.basename(videoPath, ext).toLowerCase()
  const imported = []

  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return imported
  }

  for (const entry of entries) {
    if (!entry.isFile()) continue
    const subExt = path.extname(entry.name).toLowerCase()
    if (subExt !== '.srt' && subExt !== '.vtt') continue

    const subStem = path.basename(entry.name, subExt).toLowerCase()
    if (subStem === stem || subStem.startsWith(`${stem}.`)) {
      try {
        const raw = await fsp.readFile(path.join(dir, entry.name), 'utf8')
        const vtt = srtToVtt(raw)
        const subId = crypto.randomUUID()
        const fileName = `${videoId}-${subId}.vtt`
        await fsp.writeFile(path.join(SUBTITLES_DIR, fileName), vtt, 'utf8')

        const langSuffix = subStem.length > stem.length ? subStem.slice(stem.length + 1) : 'default'
        const label = langSuffix === 'default' ? 'Phụ đề mặc định' : langSuffix.toUpperCase()
        imported.push({
          id: subId,
          label,
          language: langSuffix.slice(0, 8) || 'vi',
          fileName,
        })
      } catch {
        // Ignore unreadable subtitle files
      }
    }
  }

  return imported
}
