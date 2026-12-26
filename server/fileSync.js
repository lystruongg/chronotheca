import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { detectMediaTools, sanitizeFilename } from './media.js'
import { writeMp4MetadataNative } from './mp4Metadata.js'

const execFileAsync = promisify(execFile)

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

async function writeWithFfmpeg(filePath, metadata) {
  const ext = path.extname(filePath).toLowerCase()
  const dir = path.dirname(filePath)
  const tmpPath = path.join(dir, `.chronotheca-${Date.now()}${ext}`)

  const args = ['-y', '-i', filePath, '-map', '0', '-c', 'copy']
  if (ext === '.mp4' || ext === '.m4v' || ext === '.mov') {
    args.push('-movflags', 'use_metadata_tags')
  }
  if (metadata.title) args.push('-metadata', `title=${metadata.title}`)
  if (metadata.author) args.push('-metadata', `artist=${metadata.author}`)
  if (metadata.description) args.push('-metadata', `comment=${metadata.description}`)
  if (metadata.genre) args.push('-metadata', `genre=${metadata.genre}`)
  if (metadata.year) args.push('-metadata', `date=${metadata.year}`)
  args.push(tmpPath)

  try {
    await execFileAsync('ffmpeg', args, { timeout: 60000 })
    const stat = await fsp.stat(tmpPath)
    if (stat.size === 0) throw new Error('Tệp tạm rỗng')
    await fsp.rename(tmpPath, filePath)
    return { ok: true, engine: 'ffmpeg' }
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }
}

async function writeSidecarNfo(filePath, metadata) {
  const dir = path.dirname(filePath)
  const stem = path.basename(filePath, path.extname(filePath))
  const nfoPath = path.join(dir, `${stem}.nfo`)
  const xml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<movie>',
    `  <title>${escapeXml(metadata.title)}</title>`,
    `  <director>${escapeXml(metadata.author)}</director>`,
    `  <plot>${escapeXml(metadata.description)}</plot>`,
    `  <genre>${escapeXml(metadata.genre)}</genre>`,
    `  <year>${escapeXml(metadata.year)}</year>`,
    `  <premiered>${escapeXml(metadata.recordedAt || '')}</premiered>`,
    '</movie>',
    '',
  ].join('\n')
  await fsp.writeFile(nfoPath, xml, 'utf8')
  return { ok: true, engine: 'sidecar-nfo', nfoPath }
}

/**
 * Safely renames a video file on disk while preserving extension & avoiding collisions.
 * Only renames linked files or updates logical filename for managed files unless requested.
 */
async function renamePhysicalFile(currentPath, desiredTitle) {
  const dir = path.dirname(currentPath)
  const ext = path.extname(currentPath)
  const safeBase = sanitizeFilename(desiredTitle).replace(/\.[^.]+$/, '').trim()
  if (!safeBase) {
    return { renamed: false, filePath: currentPath, filename: path.basename(currentPath) }
  }

  let candidateName = `${safeBase}${ext}`
  let candidatePath = path.join(dir, candidateName)

  if (path.resolve(candidatePath).toLowerCase() === path.resolve(currentPath).toLowerCase()) {
    return { renamed: false, filePath: currentPath, filename: path.basename(currentPath) }
  }

  let suffix = 1
  while (fs.existsSync(candidatePath)) {
    candidateName = `${safeBase} (${suffix})${ext}`
    candidatePath = path.join(dir, candidateName)
    suffix += 1
  }

  await fsp.rename(currentPath, candidatePath)
  // Also rename matching sidecar .nfo if present alongside original file
  const oldNfo = path.join(dir, `${path.basename(currentPath, ext)}.nfo`)
  const newNfo = path.join(dir, `${path.basename(candidatePath, ext)}.nfo`)
  if (fs.existsSync(oldNfo) && !fs.existsSync(newNfo)) {
    await fsp.rename(oldNfo, newNfo).catch(() => {})
  }
  return { renamed: true, filePath: candidatePath, filename: candidateName }
}

/**
 * Synchronizes edited metadata (and optionally physical filename) back to the original video file.
 */
export async function syncMetadataToOriginalFile({
  storagePath,
  title,
  author,
  description,
  tags = [],
  recordedAt,
  syncFilename = false,
}) {
  if (!storagePath || !fs.existsSync(storagePath)) {
    return { synced: false, warning: 'Không tìm thấy tệp gốc trên ổ đĩa' }
  }

  let activePath = storagePath
  let renamed = false
  let newFilename = path.basename(storagePath)

  // Step 1: Rename physical file on disk if requested (works for both linked local files and managed files in data/videos)
  if (syncFilename && title) {
    try {
      const res = await renamePhysicalFile(activePath, title)
      activePath = res.filePath
      renamed = res.renamed
      newFilename = res.filename
    } catch (err) {
      return {
        synced: false,
        warning: `Không thể đổi tên tệp gốc (có thể tệp đang được mở): ${err.message}`,
      }
    }
  }

  // Step 2: Write metadata into container
  const year = recordedAt && !Number.isNaN(Date.parse(recordedAt))
    ? String(new Date(recordedAt).getFullYear())
    : ''
  const metaPayload = {
    title: title || '',
    author: author || '',
    description: description || '',
    genre: Array.isArray(tags) ? tags.join(', ') : '',
    year,
    recordedAt: recordedAt || '',
  }

  const ext = path.extname(activePath).toLowerCase()
  const tools = await detectMediaTools()
  let engine
  let warning = ''

  try {
    // Prefer instant in-place zero-copy MP4/MOV writer (<15ms, zero .tmp files even for multi-GB movies)
    if (ext === '.mp4' || ext === '.m4v' || ext === '.mov') {
      const res = await writeMp4MetadataNative(activePath, metaPayload)
      if (res.ok) {
        engine = res.engine
      } else if (tools.ffmpeg) {
        const ffRes = await writeWithFfmpeg(activePath, metaPayload)
        engine = ffRes.engine
      } else {
        const nfo = await writeSidecarNfo(activePath, metaPayload)
        engine = nfo.engine
        warning = 'Tệp MP4 có cấu trúc đặc biệt, đã lưu chi tiết ra tệp .nfo đi kèm'
      }
    } else if (tools.ffmpeg) {
      const res = await writeWithFfmpeg(activePath, metaPayload)
      engine = res.engine
    } else {
      const nfo = await writeSidecarNfo(activePath, metaPayload)
      engine = nfo.engine
      warning = `Định dạng ${ext || 'này'} cần FFmpeg để nhúng trực tiếp; đã lưu chi tiết ra tệp .nfo cạnh video gốc`
    }

    // Step 3: Update file mtime to match recordedAt
    if (recordedAt && !Number.isNaN(Date.parse(recordedAt))) {
      const dt = new Date(recordedAt)
      await fsp.utimes(activePath, dt, dt).catch(() => {})
    }

    return {
      synced: true,
      engine,
      renamed,
      storagePath: activePath,
      filename: newFilename,
      warning,
    }
  } catch (err) {
    return {
      synced: false,
      renamed,
      storagePath: activePath,
      filename: newFilename,
      warning: `Không thể ghi vào tệp gốc (hãy kiểm tra quyền ghi hoặc đóng ứng dụng khác đang mở tệp): ${err.message}`,
    }
  }
}
