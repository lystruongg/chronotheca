import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  SUBTITLES_DIR,
  THUMBS_DIR,
  VIDEOS_DIR,
  db,
  getAppSetting,
  getCategoryById,
  getVideoCollectionTags,
  hydrateVideo,
  hydrateVideoDetail,
  listAllCategories,
  setAppSetting,
} from './db.js'
import { inferCategoryFromPath, inferSeriesFromFilename } from './categories.js'
import { syncMetadataToOriginalFile } from './fileSync.js'
import {
  copyVideoFileToFolder,
  isProtectedSystemFolder,
  moveVideoFileToFolder,
  renameCollectionFolderOnDisk,
  resolveOrganizedDestDir,
} from './folderSync.js'
import {
  computeFastFileHash,
  detectMediaTools,
  generateFfmpegThumbnail,
  getMimeType,
  importSidecarSubtitles,
  probeVideoFile,
  sanitizeFilename,
  saveDataUrlImage,
  titleFromFilename,
  walkVideoFolder,
} from './media.js'
import {
  importVideosFromMtpPath,
  isMtpVirtualPath,
  listConnectedMtpDevices,
} from './mtpImporter.js'
import { moveTempFileSafe, receiveShortcutUpload } from './mobileShortcut.js'
import {
  openNativeFolderPicker,
  openNativeVideoFilePicker,
  resolveLocalFilePath,
} from './nativePicker.js'
import { downloadRemoteImage, lookupOnlineMetadata } from './onlineLookup.js'
import { LiveFolderWatcher } from './folderWatcher.js'
import { mergeVideoMetadataBeforeDelete, scanLibraryDuplicates } from './duplicates.js'
import { srtToVtt } from './srtToVtt.js'
import { StorageVolumeMonitor } from './volumeMonitor.js'

const PORT = Number(process.env.PORT || 3456)
const HOST = process.env.HOST || '0.0.0.0'
const DIST_DIR = path.resolve(process.cwd(), 'dist')

function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces()
  const candidates = []
  const skipNameRe = /(vethernet|wsl|hyper-v|docker|vmware|virtualbox|loopback|tailscale|zerotier|hamachi)/i

  for (const [name, list] of Object.entries(ifaces)) {
    if (!Array.isArray(list)) continue
    for (const addr of list) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      const isVirtual = skipNameRe.test(name) || addr.address.startsWith('169.254.')
      const isWifi = /(wi-?fi|wlan|wireless)/i.test(name)
      const isPrivateLan =
        addr.address.startsWith('192.168.') ||
        addr.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)
      const score = (isVirtual ? -10 : 10) + (isWifi ? 6 : 0) + (isPrivateLan ? 5 : 0)
      candidates.push({ name, address: addr.address, score })
    }
  }

  candidates.sort((a, b) => b.score - a.score)
  return candidates
}

// Connected Server-Sent Events (SSE) clients for real-time library sync
const sseClients = new Set()

function broadcastEvent(event) {
  const line = `data: ${JSON.stringify(event)}\n\n`
  for (const res of sseClients) {
    try {
      res.write(line)
    } catch {
      sseClients.delete(res)
    }
  }
}

const liveWatcher = new LiveFolderWatcher({
  onVideoFileAdded: async (fullPath, { rootFolder, collectionId, relSegments, mode = 'full' }) => {
    const resolvedFull = path.resolve(fullPath)

    // First, check if this is an OS File Explorer RENAME / MOVE of an already-indexed linked video!
    // Matches by fast partial SHA-256 hash when the old storage_path no longer exists (or changed case on Windows).
    try {
      const existingSamePath = db
        .prepare(`SELECT id FROM videos WHERE storage_path = ?`)
        .get(resolvedFull)
      if (!existingSamePath) {
        const hash = await computeFastFileHash(resolvedFull)
        const candidates = db
          .prepare(`SELECT * FROM videos WHERE file_hash = ? AND source_type = 'linked'`)
          .all(hash)

        const isOldPathMoved = (oldPath) => {
          if (!oldPath) return false
          if (!fs.existsSync(oldPath)) return true
          if (process.platform === 'win32') {
            try {
              const real = fs.realpathSync.native(oldPath)
              return real !== oldPath && real.toLowerCase() === resolvedFull.toLowerCase()
            } catch {
              return false
            }
          }
          return false
        }

        const newDirLower = path.dirname(resolvedFull).toLowerCase()
        const movedCandidates = candidates.filter((c) => isOldPathMoved(c.storage_path))
        const movedCandidate =
          movedCandidates.find(
            (c) => path.dirname(c.storage_path).toLowerCase() === newDirLower,
          ) || movedCandidates[0]

        if (movedCandidate) {
          const newFilename = path.basename(resolvedFull)
          const newTitle = titleFromFilename(newFilename)
          const oldTitle = movedCandidate.title
          const now = new Date().toISOString()
          db.prepare(
            `UPDATE videos SET title = ?, filename = ?, storage_path = ?, updated_at = ? WHERE id = ?`,
          ).run(newTitle, newFilename, resolvedFull, now, movedCandidate.id)
          liveWatcher.watchFolder(path.dirname(resolvedFull), { mode: 'rename-only' })
          broadcastEvent({
            type: 'video-renamed',
            videoId: movedCandidate.id,
            oldTitle,
            newTitle,
          })
          return
        }
      }
    } catch {
      // Fall through cleanly
    }

    // Rename-only watchers (parent folders of individually linked files like Downloads) never auto-import unrelated files
    if (mode === 'rename-only') return

    const result = await indexLocalVideoFile(fullPath, {
      collectionId: collectionId || '',
      extraFolderSegments: relSegments,
    })
    if (result.status === 'added' && result.video) {
      db.prepare(
        `UPDATE watch_folders SET last_scanned_at = ?, video_count = video_count + 1 WHERE folder_path = ?`,
      ).run(new Date().toISOString(), path.resolve(rootFolder))
      broadcastEvent({
        type: 'video-added',
        title: result.video.title,
        videoId: result.video.id,
        folderName: path.basename(rootFolder),
      })
    }
  },
  onVideoFileRemoved: async (fullPath) => {
    const resolved = path.resolve(fullPath)
    // Ignore files belonging to a USB drive that was just unplugged (handled by volume-offline)
    if (volumeMonitor.isPathOnOfflineVolume(resolved)) return
    const existing = db
      .prepare(`SELECT id, title, volume_serial FROM videos WHERE storage_path = ?`)
      .get(resolved)
    if (existing) {
      if (volumeMonitor.isPathOnOfflineVolume(resolved, existing.volume_serial)) return
      // Wait briefly so if it was an Explorer rename or USB detach, handlers run first!
      setTimeout(() => {
        if (volumeMonitor.isPathOnOfflineVolume(resolved, existing.volume_serial)) return
        const stillSame = db
          .prepare(`SELECT id, storage_path FROM videos WHERE id = ?`)
          .get(existing.id)
        if (stillSame && stillSame.storage_path === resolved && !fs.existsSync(stillSame.storage_path)) {
          broadcastEvent({
            type: 'video-missing',
            title: existing.title,
            videoId: existing.id,
          })
        }
      }, 1100)
    }
  },
})

const volumeMonitor = new StorageVolumeMonitor({
  db,
  onVolumeOffline: async (vol) => {
    const wfs = db
      .prepare(`SELECT folder_path FROM watch_folders WHERE volume_serial = ?`)
      .all(vol.volumeSerial)
    for (const wf of wfs) {
      liveWatcher.unwatchFolder(wf.folder_path)
    }
    const cnt =
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM videos WHERE volume_serial = ?`)
        .get(vol.volumeSerial)?.cnt ?? 0
    broadcastEvent({
      type: 'volume-offline',
      volumeSerial: vol.volumeSerial,
      label: vol.label || vol.driveLetter,
      driveLetter: vol.driveLetter,
      videoCount: cnt,
    })
  },
  onVolumeOnline: async (vol, { oldDriveLetter, remappedCount }) => {
    const restoredCount =
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM videos WHERE volume_serial = ?`)
        .get(vol.volumeSerial)?.cnt ?? 0

    // Re-attach watchers and run fast incremental Delta Scan on watched folders of this USB
    const wfs = db
      .prepare(
        `SELECT folder_path, default_collection_id FROM watch_folders WHERE volume_serial = ?`,
      )
      .all(vol.volumeSerial)
    let addedCount = 0
    for (const wf of wfs) {
      if (wf.folder_path && fs.existsSync(wf.folder_path)) {
        try {
          const summary = await scanSingleFolder(wf.folder_path, {
            autoCreateCollection: false,
            targetCollectionId: wf.default_collection_id || '',
            isRescan: true,
          })
          addedCount += summary.added || 0
        } catch {
          // Best-effort delta scan
        }
      }
    }

    // Re-attach rename-only watchers for individually linked files on this volume
    const linkedRows = db
      .prepare(
        `SELECT DISTINCT storage_path FROM videos WHERE source_type = 'linked' AND volume_serial = ?`,
      )
      .all(vol.volumeSerial)
    for (const row of linkedRows) {
      if (!row.storage_path) continue
      const parentDir = path.dirname(row.storage_path)
      if (fs.existsSync(parentDir)) {
        liveWatcher.watchFolder(parentDir, { mode: 'rename-only' })
      }
    }

    broadcastEvent({
      type: 'volume-online',
      volumeSerial: vol.volumeSerial,
      label: vol.label || vol.driveLetter,
      driveLetter: vol.driveLetter,
      oldDriveLetter,
      remappedCount,
      restoredCount,
      addedCount,
    })
  },
})

function initSavedFolderWatchers() {
  const folders = db
    .prepare(`SELECT folder_path, default_collection_id FROM watch_folders`)
    .all()
  for (const f of folders) {
    if (f.folder_path && fs.existsSync(f.folder_path)) {
      liveWatcher.watchFolder(f.folder_path, {
        collectionId: f.default_collection_id || '',
        mode: 'full',
      })
      // Auto-backfill linked_folder_path for collections already mapped to a safe watched folder
      if (f.default_collection_id && !isProtectedSystemFolder(f.folder_path).protected) {
        db.prepare(
          `UPDATE collections SET linked_folder_path = ? WHERE id = ? AND (linked_folder_path IS NULL OR linked_folder_path = '')`,
        ).run(path.resolve(f.folder_path), f.default_collection_id)
      }
    }
  }

  // Also register lightweight rename-only watchers on parent directories of individually linked videos
  const linkedRows = db
    .prepare(`SELECT DISTINCT storage_path FROM videos WHERE source_type = 'linked'`)
    .all()
  for (const row of linkedRows) {
    if (!row.storage_path) continue
    const parentDir = path.dirname(row.storage_path)
    if (fs.existsSync(parentDir)) {
      liveWatcher.watchFolder(parentDir, { mode: 'rename-only' })
    }
  }
}

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message })
}

async function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        reject(new Error('Payload quá lớn'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('Dữ liệu JSON không hợp lệ'))
      }
    })
    req.on('error', reject)
  })
}

async function readTextBody(req, maxBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        reject(new Error('File phụ đề quá lớn'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function safeResolveInDir(baseDir, rawFilename) {
  const clean = path.basename(decodeURIComponent(rawFilename || ''))
  if (!clean || clean === '.' || clean === '..') return null
  const full = path.resolve(baseDir, clean)
  if (!full.startsWith(path.resolve(baseDir) + path.sep)) return null
  return full
}

function streamVideoWithRange(req, res, filePath, mimeType) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    sendError(res, 404, 'Không tìm thấy tệp video trên ổ đĩa')
    return
  }

  const fileSize = stat.size
  const rangeHeader = req.headers.range

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` })
      res.end()
      return
    }

    let start = match[1] ? Number.parseInt(match[1], 10) : 0
    let end = match[2] ? Number.parseInt(match[2], 10) : fileSize - 1

    if (!match[1] && match[2]) {
      const suffixLength = Number.parseInt(match[2], 10)
      start = Math.max(0, fileSize - suffixLength)
      end = fileSize - 1
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` })
      res.end()
      return
    }

    end = Math.min(end, fileSize - 1)
    const chunkSize = end - start + 1

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': mimeType || 'video/mp4',
      'Cache-Control': 'no-cache',
    })

    if (req.method === 'HEAD') {
      res.end()
      return
    }

    const stream = fs.createReadStream(filePath, { start, end })
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
    req.on('close', () => stream.destroy())
    stream.pipe(res)
    return
  }

  res.writeHead(200, {
    'Content-Length': fileSize,
    'Accept-Ranges': 'bytes',
    'Content-Type': mimeType || 'video/mp4',
    'Cache-Control': 'no-cache',
  })

  if (req.method === 'HEAD') {
    res.end()
    return
  }

  const stream = fs.createReadStream(filePath)
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500)
    res.end()
  })
  req.on('close', () => stream.destroy())
  stream.pipe(res)
}

const ONLINE_VIDEO_SQL = `NOT EXISTS (
  SELECT 1 FROM storage_volumes sv
  WHERE sv.volume_serial = v.volume_serial AND sv.is_online = 0
)`

function getLibraryStats() {
  const agg = db
    .prepare(
      `SELECT
        COUNT(*) AS totalVideos,
        COALESCE(SUM(v.file_size), 0) AS totalBytes,
        COALESCE(SUM(v.duration), 0) AS totalDuration,
        SUM(CASE WHEN v.is_favorite = 1 THEN 1 ELSE 0 END) AS favoriteCount,
        SUM(CASE WHEN v.watch_later = 1 THEN 1 ELSE 0 END) AS watchLaterCount,
        SUM(CASE WHEN v.watch_position > 1 AND v.completed = 0 THEN 1 ELSE 0 END) AS continueCount
       FROM videos v
       WHERE ${ONLINE_VIDEO_SQL}`,
    )
    .get()

  const offlineVideoCount =
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM videos v
         WHERE EXISTS (
           SELECT 1 FROM storage_volumes sv
           WHERE sv.volume_serial = v.volume_serial AND sv.is_online = 0
         )`,
      )
      .get()?.cnt ?? 0

  const offlineVolumes = db
    .prepare(
      `SELECT sv.volume_serial AS volumeSerial, sv.label, sv.drive_letter AS driveLetter,
              COUNT(v.id) AS videoCount
       FROM storage_volumes sv
       INNER JOIN videos v ON v.volume_serial = sv.volume_serial
       WHERE sv.is_online = 0
       GROUP BY sv.volume_serial`,
    )
    .all()

  const collectionCount = db.prepare(`SELECT COUNT(*) AS cnt FROM collections`).get()?.cnt ?? 0
  const tagCount = db.prepare(`SELECT COUNT(*) AS cnt FROM tags`).get()?.cnt ?? 0
  const bookmarkCount = db.prepare(`SELECT COUNT(*) AS cnt FROM bookmarks`).get()?.cnt ?? 0

  return {
    totalVideos: agg?.totalVideos ?? 0,
    totalBytes: agg?.totalBytes ?? 0,
    totalDuration: agg?.totalDuration ?? 0,
    favoriteCount: agg?.favoriteCount ?? 0,
    watchLaterCount: agg?.watchLaterCount ?? 0,
    continueCount: agg?.continueCount ?? 0,
    offlineVideoCount,
    offlineVolumes,
    collectionCount,
    tagCount,
    bookmarkCount,
  }
}

function setVideoTags(videoId, tagNamesOrIds) {
  if (!Array.isArray(tagNamesOrIds)) return

  db.prepare(`DELETE FROM video_tags WHERE video_id = ?`).run(videoId)

  const insertTag = db.prepare(
    `INSERT OR IGNORE INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)`,
  )
  const findTagByName = db.prepare(`SELECT id FROM tags WHERE lower(name) = lower(?)`)
  const findTagById = db.prepare(`SELECT id FROM tags WHERE id = ?`)
  const linkTag = db.prepare(`INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)`)

  const now = new Date().toISOString()
  for (const item of tagNamesOrIds) {
    if (typeof item === 'string') {
      const trimmed = item.trim()
      if (!trimmed) continue
      let existing = findTagById.get(trimmed) || findTagByName.get(trimmed)
      if (!existing) {
        const newId = crypto.randomUUID()
        insertTag.run(newId, trimmed, '#e48ea6', now)
        existing = { id: newId }
      }
      linkTag.run(videoId, existing.id)
    } else if (item && typeof item.name === 'string') {
      const trimmed = item.name.trim()
      if (!trimmed) continue
      let existing = findTagByName.get(trimmed)
      if (!existing) {
        const newId = crypto.randomUUID()
        insertTag.run(newId, trimmed, item.color || '#e48ea6', now)
        existing = { id: newId }
      }
      linkTag.run(videoId, existing.id)
    }
  }
}

function listCollectionTagsWithCounts(collectionId) {
  return db
    .prepare(
      `SELECT ct.id, ct.collection_id AS collectionId, ct.name, ct.color, ct.created_at AS createdAt,
              COUNT(cvt.video_id) AS videoCount
       FROM collection_tags ct
       LEFT JOIN collection_video_tags cvt
         ON cvt.collection_tag_id = ct.id AND cvt.collection_id = ct.collection_id
       WHERE ct.collection_id = ?
       GROUP BY ct.id
       ORDER BY videoCount DESC, lower(ct.name) ASC`,
    )
    .all(collectionId)
}

function getParsedAppSettings() {
  const iphoneDefaultDestDir = getAppSetting('iphone_default_dest_dir', '').trim()
  const iphoneDefaultOrganize = getAppSetting('iphone_default_organize', 'flat') || 'flat'
  let recentArchiveDirs = []
  try {
    const parsed = JSON.parse(getAppSetting('recent_archive_dirs', '[]') || '[]')
    if (Array.isArray(parsed)) {
      recentArchiveDirs = parsed.filter((d) => typeof d === 'string' && d.trim())
    }
  } catch {
    recentArchiveDirs = []
  }
  return {
    iphoneDefaultDestDir,
    iphoneDefaultDestExists: Boolean(iphoneDefaultDestDir && fs.existsSync(iphoneDefaultDestDir)),
    iphoneDefaultOrganize: ['flat', 'year_month', 'category'].includes(iphoneDefaultOrganize)
      ? iphoneDefaultOrganize
      : 'flat',
    recentArchiveDirs,
  }
}

function recordRecentArchiveDir(dirPath) {
  const resolved = path.resolve(dirPath)
  const { recentArchiveDirs } = getParsedAppSettings()
  const next = [
    resolved,
    ...recentArchiveDirs.filter((d) => d.toLowerCase() !== resolved.toLowerCase()),
  ].slice(0, 6)
  setAppSetting('recent_archive_dirs', JSON.stringify(next))
  return next
}

async function resolveDefaultIphoneDest({ recordedAt = '', categoryName = '' } = {}) {
  const settings = getParsedAppSettings()
  if (!settings.iphoneDefaultDestDir || !fs.existsSync(settings.iphoneDefaultDestDir)) {
    return ''
  }
  try {
    return await resolveOrganizedDestDir(
      settings.iphoneDefaultDestDir,
      settings.iphoneDefaultOrganize,
      { recordedAt, categoryName },
    )
  } catch {
    return ''
  }
}

async function handleUploadVideo(req, res, url) {
  const rawName = decodeURIComponent(
    req.headers['x-file-name'] || url.searchParams.get('filename') || 'video.mp4',
  )
  const filename = sanitizeFilename(rawName)
  const ext = path.extname(filename).toLowerCase() || '.mp4'
  const mimeType = req.headers['x-mime-type'] || getMimeType(filename)
  const modifiedHeader = req.headers['x-file-modified'] || url.searchParams.get('modified')
  const titleHeader = req.headers['x-video-title']
    ? decodeURIComponent(req.headers['x-video-title'])
    : null
  const collectionId = req.headers['x-collection-id']
    ? decodeURIComponent(String(req.headers['x-collection-id'])).trim()
    : (url.searchParams.get('collectionId') || '').trim()
  const requestedDestDir = req.headers['x-dest-dir']
    ? decodeURIComponent(String(req.headers['x-dest-dir'])).trim()
    : ''

  const videoId = crypto.randomUUID()

  // Direct-to-Collection Folder Upload (e.g. from iPhone Mobile LAN into G:\film without touching C:\data\videos!)
  let targetDestDir = ''
  if (requestedDestDir && fs.existsSync(requestedDestDir)) {
    targetDestDir = path.resolve(requestedDestDir)
  } else if (collectionId) {
    const colRow = db
      .prepare(`SELECT linked_folder_path FROM collections WHERE id = ?`)
      .get(collectionId)
    if (colRow?.linked_folder_path && fs.existsSync(colRow.linked_folder_path)) {
      targetDestDir = path.resolve(colRow.linked_folder_path)
    }
  }
  if (!targetDestDir) {
    const fallbackCat = getCategoryById(inferCategoryFromPath(filename)).name
    targetDestDir = await resolveDefaultIphoneDest({ categoryName: fallbackCat })
  }

  let storedFilePath
  let finalFilename = filename
  let sourceType = 'uploaded'

  if (targetDestDir) {
    const parsedName = path.parse(filename)
    let candidate = path.join(targetDestDir, filename)
    let idx = 2
    while (fs.existsSync(candidate)) {
      candidate = path.join(targetDestDir, `${parsedName.name} (${idx})${parsedName.ext || ext}`)
      idx += 1
    }
    storedFilePath = candidate
    finalFilename = path.basename(candidate)
    sourceType = 'linked'
    liveWatcher.suppressTemporarily(storedFilePath, 8000)
  } else {
    storedFilePath = path.join(VIDEOS_DIR, `${videoId}${ext}`)
  }

  try {
    await pipeline(req, fs.createWriteStream(storedFilePath))
  } catch {
    await fsp.rm(storedFilePath, { force: true }).catch(() => {})
    sendError(res, 500, 'Tải tệp video thất bại')
    return
  }

  let stat
  try {
    stat = await fsp.stat(storedFilePath)
    if (stat.size === 0) {
      await fsp.rm(storedFilePath, { force: true }).catch(() => {})
      sendError(res, 400, 'Tệp video trống')
      return
    }
  } catch {
    sendError(res, 500, 'Không thể đọc tệp vừa tải lên')
    return
  }

  const fileHash = await computeFastFileHash(storedFilePath)
  const existing = db.prepare(`SELECT * FROM videos WHERE file_hash = ?`).get(fileHash)
  if (existing) {
    await fsp.rm(storedFilePath, { force: true }).catch(() => {})
    if (collectionId) {
      const nextPos =
        (db
          .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
          .get(collectionId)?.m ?? -1) + 1
      db.prepare(
        `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
         VALUES (?, ?, ?, ?)`,
      ).run(collectionId, existing.id, nextPos, new Date().toISOString())
    }
    sendJson(res, 200, {
      duplicate: true,
      message: 'Video này đã tồn tại trong thư viện',
      video: hydrateVideoDetail(existing, { collectionId }),
    })
    return
  }

  const probed = await probeVideoFile(storedFilePath)
  const thumbFile = probed ? await generateFfmpegThumbnail(storedFilePath, videoId, probed.duration) : null

  const now = new Date().toISOString()
  let recordedAt = now
  if (probed?.creationTime && !Number.isNaN(Date.parse(probed.creationTime))) {
    recordedAt = new Date(probed.creationTime).toISOString()
  } else if (modifiedHeader) {
    const parsedTime = Number(modifiedHeader)
    if (!Number.isNaN(parsedTime) && parsedTime > 0) {
      recordedAt = new Date(parsedTime).toISOString()
    } else if (!Number.isNaN(Date.parse(modifiedHeader))) {
      recordedAt = new Date(modifiedHeader).toISOString()
    }
  }

  const title = (titleHeader && titleHeader.trim()) || titleFromFilename(finalFilename)
  const requestedCategory = req.headers['x-video-category']
    ? decodeURIComponent(String(req.headers['x-video-category']))
    : ''
  const inferredCat = requestedCategory || inferCategoryFromPath(finalFilename)
  const categoryId = getCategoryById(inferredCat).id
  const seriesName = inferSeriesFromFilename(finalFilename, categoryId)
  const volInfo =
    sourceType === 'linked'
      ? volumeMonitor.getVolumeInfoForPath(storedFilePath)
      : { volumeSerial: '', volumeRelPath: '' }

  db.prepare(
    `INSERT INTO videos (
      id, title, author, description, category_id, series_name, filename, storage_path, source_type, mime_type,
      file_size, file_hash, duration, width, height, codec,
      recorded_at, created_at, updated_at, thumbnail_file, volume_serial, volume_rel_path
    ) VALUES (?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    videoId,
    title,
    categoryId,
    seriesName,
    finalFilename,
    storedFilePath,
    sourceType,
    mimeType,
    stat.size,
    fileHash,
    probed?.duration || 0,
    probed?.width || 0,
    probed?.height || 0,
    probed?.codec || '',
    recordedAt,
    now,
    now,
    thumbFile,
    volInfo.volumeSerial,
    volInfo.volumeRelPath,
  )

  if (collectionId) {
    const nextPos =
      (db
        .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
        .get(collectionId)?.m ?? -1) + 1
    db.prepare(
      `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
       VALUES (?, ?, ?, ?)`,
    ).run(collectionId, videoId, nextPos, now)
  }

  if (sourceType === 'linked') {
    liveWatcher.watchFolder(path.dirname(storedFilePath), { mode: 'rename-only' })
  }

  const created = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
  broadcastEvent({
    type: 'video-added',
    title,
    videoId,
    folderName: targetDestDir ? path.basename(targetDestDir) : '',
  })
  sendJson(res, 201, {
    duplicate: false,
    video: hydrateVideoDetail(created, { collectionId }),
    savedToFolder: targetDestDir || '',
  })
}

async function handleMobileShortcutUpload(req, res, url) {
  let received
  try {
    received = await receiveShortcutUpload(req, url)
  } catch (err) {
    sendError(res, 400, err.message || 'Không thể nhận video từ Phím tắt iPhone')
    return
  }

  const { tempPath, filename, phoneAssetName = '', mimeType, fields } = received
  try {
    const stat = await fsp.stat(tempPath)
    if (stat.size === 0) {
      await fsp.rm(tempPath, { force: true }).catch(() => {})
      sendError(res, 400, 'Tệp video gửi từ điện thoại bị trống')
      return
    }

    // Resolve target Collection by ID or case-insensitive Name (query param or multipart field)
    const colParam = (
      url.searchParams.get('collectionId') ||
      url.searchParams.get('collection') ||
      fields.collectionId ||
      fields.collection ||
      ''
    ).trim()

    let targetCol = null
    if (colParam) {
      targetCol =
        db
          .prepare(`SELECT id, name, linked_folder_path FROM collections WHERE id = ?`)
          .get(colParam) ||
        db
          .prepare(
            `SELECT id, name, linked_folder_path FROM collections WHERE lower(trim(name)) = lower(?)`,
          )
          .get(colParam) ||
        null
    }

    const fileHash = await computeFastFileHash(tempPath)
    let existing = db.prepare(`SELECT * FROM videos WHERE file_hash = ?`).get(fileHash)
    if (!existing && phoneAssetName) {
      existing =
        db
          .prepare(
            `SELECT * FROM videos WHERE lower(phone_asset_name) = lower(?) AND ABS(file_size - ?) <= 4096`,
          )
          .get(phoneAssetName, stat.size) || null
    }
    if (existing) {
      await fsp.rm(tempPath, { force: true }).catch(() => {})
      if (phoneAssetName && !existing.phone_asset_name) {
        db.prepare(`UPDATE videos SET phone_asset_name = ? WHERE id = ?`).run(
          phoneAssetName,
          existing.id,
        )
      }
      if (targetCol) {
        const nextPos =
          (db
            .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
            .get(targetCol.id)?.m ?? -1) + 1
        db.prepare(
          `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
           VALUES (?, ?, ?, ?)`,
        ).run(targetCol.id, existing.id, nextPos, new Date().toISOString())
      }
      sendJson(res, 200, {
        ok: true,
        duplicate: true,
        canDeleteFromPhone: true,
        phoneAssetName: phoneAssetName || existing.phone_asset_name || '',
        title: existing.title,
        filename: existing.filename,
        savedTo: existing.storage_path,
        collectionName: targetCol?.name || '',
        message: 'Video đã có sẵn trên máy tính — an toàn để xóa khỏi iPhone',
      })
      return
    }

    const explicitDestDir = (url.searchParams.get('destDir') || fields.destDir || '').trim()
    let targetDestDir = ''
    if (explicitDestDir && fs.existsSync(explicitDestDir)) {
      targetDestDir = path.resolve(explicitDestDir)
    } else if (targetCol?.linked_folder_path && fs.existsSync(targetCol.linked_folder_path)) {
      targetDestDir = path.resolve(targetCol.linked_folder_path)
    } else {
      const inferredCatName = getCategoryById(inferCategoryFromPath(filename)).name
      targetDestDir = await resolveDefaultIphoneDest({ categoryName: inferredCatName })
    }

    const videoId = crypto.randomUUID()
    const ext = path.extname(filename).toLowerCase() || '.mp4'
    let storedFilePath
    let finalFilename = filename
    let sourceType = 'uploaded'

    if (targetDestDir) {
      const parsedName = path.parse(filename)
      let candidate = path.join(targetDestDir, filename)
      let idx = 2
      while (fs.existsSync(candidate)) {
        candidate = path.join(targetDestDir, `${parsedName.name} (${idx})${parsedName.ext || ext}`)
        idx += 1
      }
      storedFilePath = candidate
      finalFilename = path.basename(candidate)
      sourceType = 'linked'
      liveWatcher.suppressTemporarily(storedFilePath, 8000)
    } else {
      storedFilePath = path.join(VIDEOS_DIR, `${videoId}${ext}`)
    }

    await moveTempFileSafe(tempPath, storedFilePath)

    const probed = await probeVideoFile(storedFilePath)
    const thumbFile = probed
      ? await generateFfmpegThumbnail(storedFilePath, videoId, probed.duration)
      : null
    const now = new Date().toISOString()
    const recordedAt =
      probed?.creationTime && !Number.isNaN(Date.parse(probed.creationTime))
        ? new Date(probed.creationTime).toISOString()
        : now

    const title = (fields.title || url.searchParams.get('title') || '').trim() || titleFromFilename(finalFilename)
    const categoryId = getCategoryById(inferCategoryFromPath(finalFilename)).id
    const seriesName = inferSeriesFromFilename(finalFilename, categoryId)
    const volInfo =
      sourceType === 'linked'
        ? volumeMonitor.getVolumeInfoForPath(storedFilePath)
        : { volumeSerial: '', volumeRelPath: '' }

    db.prepare(
      `INSERT INTO videos (
        id, title, author, description, category_id, series_name, filename, storage_path, source_type, mime_type,
        file_size, file_hash, duration, width, height, codec,
        recorded_at, created_at, updated_at, thumbnail_file, volume_serial, volume_rel_path, phone_asset_name
      ) VALUES (?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      videoId,
      title,
      categoryId,
      seriesName,
      finalFilename,
      storedFilePath,
      sourceType,
      getMimeType(finalFilename) || mimeType,
      stat.size,
      fileHash,
      probed?.duration || 0,
      probed?.width || 0,
      probed?.height || 0,
      probed?.codec || '',
      recordedAt,
      now,
      now,
      thumbFile,
      volInfo.volumeSerial,
      volInfo.volumeRelPath,
      phoneAssetName,
    )

    if (targetCol) {
      const nextPos =
        (db
          .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
          .get(targetCol.id)?.m ?? -1) + 1
      db.prepare(
        `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
         VALUES (?, ?, ?, ?)`,
      ).run(targetCol.id, videoId, nextPos, now)
    }

    if (sourceType === 'linked') {
      liveWatcher.watchFolder(path.dirname(storedFilePath), { mode: 'rename-only' })
    }

    broadcastEvent({
      type: 'video-added',
      title,
      videoId,
      folderName: targetCol?.name || (targetDestDir ? path.basename(targetDestDir) : 'iPhone'),
    })

    sendJson(res, 201, {
      ok: true,
      duplicate: false,
      canDeleteFromPhone: true,
      phoneAssetName,
      videoId,
      title,
      filename: finalFilename,
      savedTo: storedFilePath,
      collectionName: targetCol?.name || '',
      message: targetCol
        ? `Đã lưu "${title}" vào bộ "${targetCol.name}"`
        : `Đã lưu "${title}" vào Chronotheca`,
    })
  } catch (err) {
    await fsp.rm(tempPath, { force: true }).catch(() => {})
    sendError(res, 500, err.message || 'Lưu video từ Phím tắt iPhone thất bại')
  }
}

function getKnownLocalSearchDirs() {
  const dirs = new Set()
  const folders = db.prepare(`SELECT folder_path FROM watch_folders`).all()
  for (const f of folders) {
    if (f.folder_path) dirs.add(f.folder_path)
  }
  const linked = db
    .prepare(`SELECT DISTINCT storage_path FROM videos WHERE source_type = 'linked'`)
    .all()
  for (const row of linked) {
    if (row.storage_path) dirs.add(path.dirname(row.storage_path))
  }
  return Array.from(dirs)
}

/**
 * Links a real video file on the user's computer directly into Chronotheca
 * WITHOUT copying it into data/videos/.
 */
async function indexLocalVideoFile(filePath, { collectionId = '', extraFolderSegments = [] } = {}) {
  const resolvedPath = path.resolve(filePath)
  let stat
  try {
    stat = await fsp.stat(resolvedPath)
    if (!stat.isFile() || stat.size === 0) {
      return { status: 'invalid' }
    }
  } catch {
    return { status: 'missing' }
  }

  const now = new Date().toISOString()
  const linkCollection = (vidId) => {
    if (!collectionId) return
    const nextPos =
      (db
        .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
        .get(collectionId)?.m ?? -1) + 1
    db.prepare(
      `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
       VALUES (?, ?, ?, ?)`,
    ).run(collectionId, vidId, nextPos, now)
  }

  const existingByPath = db.prepare(`SELECT * FROM videos WHERE storage_path = ?`).get(resolvedPath)
  if (existingByPath) {
    linkCollection(existingByPath.id)
    return {
      status: 'duplicate',
      video: hydrateVideoDetail(existingByPath, { collectionId }),
    }
  }

  const fileHash = await computeFastFileHash(resolvedPath)
  const existingByHash = db.prepare(`SELECT * FROM videos WHERE file_hash = ?`).get(fileHash)
  if (existingByHash) {
    // If existing was an uploaded copy inside data/videos and we now found the real local file, upgrade it to linked!
    if (existingByHash.source_type === 'uploaded' && existingByHash.storage_path !== resolvedPath) {
      const oldCopyPath = existingByHash.storage_path
      db.prepare(
        `UPDATE videos SET source_type = 'linked', storage_path = ?, filename = ?, updated_at = ? WHERE id = ?`,
      ).run(resolvedPath, path.basename(resolvedPath), now, existingByHash.id)
      if (oldCopyPath && oldCopyPath.startsWith(VIDEOS_DIR)) {
        await fsp.rm(oldCopyPath, { force: true }).catch(() => {})
      }
      linkCollection(existingByHash.id)
      const upgraded = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(existingByHash.id)
      return {
        status: 'upgraded',
        video: hydrateVideoDetail(upgraded, { collectionId }),
      }
    }
    linkCollection(existingByHash.id)
    return {
      status: 'duplicate',
      video: hydrateVideoDetail(existingByHash, { collectionId }),
    }
  }

  const videoId = crypto.randomUUID()
  const filename = path.basename(resolvedPath)
  const parentName = path.basename(path.dirname(resolvedPath))
  const categoryId = getCategoryById(
    inferCategoryFromPath(filename, [...extraFolderSegments, parentName]),
  ).id
  const seriesName = inferSeriesFromFilename(filename, categoryId)

  const probed = await probeVideoFile(resolvedPath)
  const thumbFile = probed ? await generateFfmpegThumbnail(resolvedPath, videoId, probed.duration) : null
  const recordedAt =
    probed?.creationTime && !Number.isNaN(Date.parse(probed.creationTime))
      ? new Date(probed.creationTime).toISOString()
      : stat.mtime.toISOString()

  const volInfo = volumeMonitor.getVolumeInfoForPath(resolvedPath)
  db.prepare(
    `INSERT INTO videos (
      id, title, author, description, category_id, series_name, filename, storage_path, source_type, mime_type,
      file_size, file_hash, duration, width, height, codec,
      recorded_at, created_at, updated_at, thumbnail_file, volume_serial, volume_rel_path
    ) VALUES (?, ?, '', '', ?, ?, ?, ?, 'linked', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    videoId,
    titleFromFilename(filename),
    categoryId,
    seriesName,
    filename,
    resolvedPath,
    getMimeType(filename),
    stat.size,
    fileHash,
    probed?.duration || 0,
    probed?.width || 0,
    probed?.height || 0,
    probed?.codec || '',
    recordedAt,
    now,
    now,
    thumbFile,
    volInfo.volumeSerial,
    volInfo.volumeRelPath,
  )

  linkCollection(videoId)

  // Ensure lightweight rename watcher covers this newly linked file's parent directory
  liveWatcher.watchFolder(path.dirname(resolvedPath), { mode: 'rename-only' })

  const subs = await importSidecarSubtitles(resolvedPath, videoId)
  const insertSub = db.prepare(
    `INSERT INTO subtitles (id, video_id, label, language, file_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  for (const sub of subs) {
    insertSub.run(sub.id, videoId, sub.label, sub.language, sub.fileName, now)
  }

  const created = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
  return {
    status: 'added',
    subtitlesImported: subs.length,
    video: hydrateVideoDetail(created, { collectionId }),
  }
}

function revealFileInOs(filePath) {
  let resolved = path.resolve(filePath)
  try {
    resolved = fs.realpathSync.native(resolved)
  } catch {
    // Keep path.resolve result if realpath fails
  }

  if (process.platform === 'win32') {
    const winPath = path.win32.resolve(resolved)
    // explorer.exe requires quotes ONLY around the path (not around /select,),
    // so windowsVerbatimArguments: true is essential when paths have spaces or Unicode.
    const child = spawn('explorer.exe', [`/select,"${winPath}"`], {
      windowsVerbatimArguments: true,
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
  } else if (process.platform === 'darwin') {
    const child = spawn('open', ['-R', resolved], { detached: true, stdio: 'ignore' })
    child.unref()
  } else {
    const child = spawn('xdg-open', [path.dirname(resolved)], { detached: true, stdio: 'ignore' })
    child.unref()
  }
}

async function deleteOriginalFileOnDisk(filePath) {
  const resolved = path.resolve(filePath)
  if (!fs.existsSync(resolved)) return { removed: false, method: 'missing' }

  // Try sending to Windows Recycle Bin first for extra safety (file still disappears immediately from folder)
  if (process.platform === 'win32') {
    try {
      const psScript = `
Add-Type -AssemblyName Microsoft.VisualBasic
[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
  '${resolved.replace(/'/g, "''")}',
  [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
  [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
)
`
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
      await new Promise((resolve, reject) => {
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
          { stdio: 'ignore', windowsHide: true },
        )
        child.on('error', reject)
        child.on('exit', (code) =>
          code === 0 ? resolve() : reject(new Error(`RecycleBin exit ${code}`)),
        )
      })
      if (!fs.existsSync(resolved)) {
        return { removed: true, method: 'recycle-bin' }
      }
    } catch {
      // Fallback to direct unlink if Recycle Bin is unavailable on this drive
    }
  }

  await fsp.rm(resolved, { force: true })
  return { removed: !fs.existsSync(resolved), method: 'permanent' }
}

async function deleteSingleVideoRecord(
  videoId,
  { deleteOriginal = false, deleteOnPhone = false } = {},
) {
  const existing = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
  if (!existing) return { deleted: false, deletedOriginalFile: false, method: 'missing' }

  const subs = db.prepare(`SELECT file_name FROM subtitles WHERE video_id = ?`).all(videoId)
  let frames
  try {
    frames = JSON.parse(existing.preview_frames_json || '[]')
  } catch {
    frames = []
  }

  let fileDeleteResult = { removed: false, method: 'kept' }
  const shouldDeleteDiskFile =
    existing.storage_path && (existing.source_type === 'uploaded' || deleteOriginal)

  if (shouldDeleteDiskFile) {
    liveWatcher.suppressTemporarily(existing.storage_path, 4500)
    if (existing.source_type === 'linked' && deleteOriginal) {
      fileDeleteResult = await deleteOriginalFileOnDisk(existing.storage_path)
      const ext = path.extname(existing.storage_path)
      const sidecarNfo = path.join(
        path.dirname(existing.storage_path),
        `${path.basename(existing.storage_path, ext)}.nfo`,
      )
      if (fs.existsSync(sidecarNfo)) {
        await fsp.rm(sidecarNfo, { force: true }).catch(() => {})
      }
    } else {
      await fsp.rm(existing.storage_path, { force: true })
      fileDeleteResult = { removed: true, method: 'managed-copy' }
    }
  }

  let queuedForPhoneDelete = false
  if (deleteOnPhone && existing.phone_asset_name && existing.phone_asset_name.trim()) {
    const cleanAsset = existing.phone_asset_name.trim()
    const alreadyQueued = db
      .prepare(`SELECT id FROM phone_delete_queue WHERE lower(phone_asset_name) = lower(?)`)
      .get(cleanAsset)
    if (!alreadyQueued) {
      db.prepare(
        `INSERT INTO phone_delete_queue (id, video_title, phone_asset_name, file_size, recorded_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        existing.title || cleanAsset,
        cleanAsset,
        existing.file_size || 0,
        existing.recorded_at || '',
        new Date().toISOString(),
      )
      broadcastEvent({ type: 'phone-delete-queue-updated' })
    }
    queuedForPhoneDelete = true
  }

  db.prepare(`DELETE FROM videos WHERE id = ?`).run(videoId)

  if (existing.thumbnail_file) {
    await fsp.rm(path.join(THUMBS_DIR, existing.thumbnail_file), { force: true }).catch(() => {})
  }
  for (const frame of frames) {
    await fsp.rm(path.join(THUMBS_DIR, frame), { force: true }).catch(() => {})
  }
  for (const sub of subs) {
    await fsp.rm(path.join(SUBTITLES_DIR, sub.file_name), { force: true }).catch(() => {})
  }

  return {
    deleted: true,
    deletedOriginalFile: fileDeleteResult.removed,
    deleteMethod: fileDeleteResult.method,
    queuedForPhoneDelete,
  }
}

async function scanSingleFolder(
  resolvedDir,
  { autoCreateCollection = true, targetCollectionId = '', isRescan = false } = {},
) {
  const files = await walkVideoFolder(resolvedDir)
  const now = new Date().toISOString()

  let targetCollection = null
  if (targetCollectionId) {
    const explicitCol = db
      .prepare(`SELECT id, name FROM collections WHERE id = ?`)
      .get(targetCollectionId)
    if (explicitCol) {
      targetCollection = explicitCol
    }
  } else if (!isRescan && autoCreateCollection && files.length > 0) {
    const folderTitle = path.basename(resolvedDir).trim()
    if (folderTitle) {
      const existingCol = db
        .prepare(`SELECT id, name FROM collections WHERE lower(trim(name)) = lower(?)`)
        .get(folderTitle)
      if (existingCol) {
        targetCollection = existingCol
      } else {
        const colId = crypto.randomUUID()
        db.prepare(
          `INSERT INTO collections (id, name, description, color, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(colId, folderTitle, `Tự động liên kết từ thư mục ${resolvedDir}`, '#e48ea6', now, now)
        targetCollection = { id: colId, name: folderTitle }
      }
    }
  }

  let added = 0
  let skipped = 0
  let subtitlesImported = 0

  const findByPath = db.prepare(`SELECT id FROM videos WHERE storage_path = ?`)
  const findByHash = db.prepare(`SELECT id FROM videos WHERE file_hash = ?`)
  const insertVideo = db.prepare(
    `INSERT INTO videos (
      id, title, author, description, category_id, series_name, filename, storage_path, source_type, mime_type,
      file_size, file_hash, duration, width, height, codec,
      recorded_at, created_at, updated_at, thumbnail_file, volume_serial, volume_rel_path
    ) VALUES (?, ?, '', '', ?, ?, ?, ?, 'linked', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const insertSub = db.prepare(
    `INSERT INTO subtitles (id, video_id, label, language, file_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  const linkToCol = db.prepare(
    `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
     VALUES (?, ?, ?, ?)`,
  )
  let colPos = targetCollection
    ? (db
        .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
        .get(targetCollection.id)?.m ?? -1) + 1
    : 0

  for (const filePath of files) {
    const existingByPath = findByPath.get(filePath)
    if (existingByPath) {
      if (targetCollection && !isRescan) {
        linkToCol.run(targetCollection.id, existingByPath.id, colPos++, now)
      }
      skipped += 1
      continue
    }

    let stat
    try {
      stat = await fsp.stat(filePath)
      if (stat.size === 0) continue
    } catch {
      continue
    }

    const fileHash = await computeFastFileHash(filePath)
    const existingByHash = findByHash.get(fileHash)
    if (existingByHash) {
      if (targetCollection && !isRescan) {
        linkToCol.run(targetCollection.id, existingByHash.id, colPos++, now)
      }
      skipped += 1
      continue
    }

    const videoId = crypto.randomUUID()
    const filename = path.basename(filePath)
    const relSegments = path.relative(resolvedDir, filePath).split(path.sep).slice(0, -1)
    const categoryId = getCategoryById(inferCategoryFromPath(filename, relSegments)).id
    const seriesName = inferSeriesFromFilename(filename, categoryId)

    const probed = await probeVideoFile(filePath)
    const thumbFile = probed ? await generateFfmpegThumbnail(filePath, videoId, probed.duration) : null
    const recordedAt =
      probed?.creationTime && !Number.isNaN(Date.parse(probed.creationTime))
        ? new Date(probed.creationTime).toISOString()
        : stat.mtime.toISOString()

    const fileVol = volumeMonitor.getVolumeInfoForPath(filePath)
    insertVideo.run(
      videoId,
      titleFromFilename(filename),
      categoryId,
      seriesName,
      filename,
      filePath,
      getMimeType(filename),
      stat.size,
      fileHash,
      probed?.duration || 0,
      probed?.width || 0,
      probed?.height || 0,
      probed?.codec || '',
      recordedAt,
      now,
      now,
      thumbFile,
      fileVol.volumeSerial,
      fileVol.volumeRelPath,
    )

    if (targetCollection) {
      linkToCol.run(targetCollection.id, videoId, colPos++, now)
    }

    const subs = await importSidecarSubtitles(filePath, videoId)
    for (const sub of subs) {
      insertSub.run(sub.id, videoId, sub.label, sub.language, sub.fileName, now)
      subtitlesImported += 1
    }

    added += 1
  }

  const existingFolder = db
    .prepare(`SELECT id FROM watch_folders WHERE folder_path = ?`)
    .get(resolvedDir)

  const dirVol = volumeMonitor.getVolumeInfoForPath(resolvedDir)
  const savedColId = targetCollection?.id || ''
  if (existingFolder) {
    db.prepare(
      `UPDATE watch_folders
       SET last_scanned_at = ?, video_count = ?, default_collection_id = ?, volume_serial = ?, volume_rel_path = ?
       WHERE id = ?`,
    ).run(now, files.length, savedColId, dirVol.volumeSerial, dirVol.volumeRelPath, existingFolder.id)
  } else {
    db.prepare(
      `INSERT INTO watch_folders (id, folder_path, last_scanned_at, video_count, default_collection_id, volume_serial, volume_rel_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      resolvedDir,
      now,
      files.length,
      savedColId,
      dirVol.volumeSerial,
      dirVol.volumeRelPath,
      now,
    )
  }

  if (savedColId && !isProtectedSystemFolder(resolvedDir).protected) {
    db.prepare(
      `UPDATE collections
       SET linked_folder_path = ?, linked_volume_serial = ?, linked_volume_rel_path = ?
       WHERE id = ? AND (linked_folder_path IS NULL OR linked_folder_path = '')`,
    ).run(resolvedDir, dirVol.volumeSerial, dirVol.volumeRelPath, savedColId)
  }

  liveWatcher.watchFolder(resolvedDir, {
    collectionId: savedColId || '',
    mode: 'full',
  })

  return {
    folderPath: resolvedDir,
    totalFound: files.length,
    added,
    skipped,
    subtitlesImported,
    collection: targetCollection,
  }
}

async function handleScanFolder(req, res) {
  let body
  try {
    body = await readJsonBody(req)
  } catch (err) {
    sendError(res, 400, err.message)
    return
  }

  const rawPath = String(body.folderPath || '').trim()
  if (!rawPath) {
    sendError(res, 400, 'Vui lòng nhập đường dẫn thư mục hợp lệ')
    return
  }

  const targetCollectionId =
    typeof body.targetCollectionId === 'string' ? body.targetCollectionId.trim() : ''

  // Handle Windows MTP/PTP virtual paths (e.g. "This PC\Apple iPhone\Internal Storage\196912__")
  if (isMtpVirtualPath(rawPath)) {
    let destFromCol = ''
    if (targetCollectionId) {
      const colRow = db
        .prepare(`SELECT linked_folder_path FROM collections WHERE id = ?`)
        .get(targetCollectionId)
      if (colRow?.linked_folder_path && fs.existsSync(colRow.linked_folder_path)) {
        destFromCol = colRow.linked_folder_path
      }
    }
    const explicitLocalDest =
      typeof body.localDestDir === 'string' && body.localDestDir.trim()
        ? path.resolve(body.localDestDir.trim())
        : destFromCol

    if (!explicitLocalDest) {
      sendError(
        res,
        400,
        'Vui lòng chọn "Nơi lưu..." trên máy tính (hoặc chọn Bộ sưu tập đã gắn thư mục gốc) — Chronotheca không tự tạo thư mục trên ổ C ngoài ý muốn.',
      )
      return
    }

    let mtpRes
    try {
      mtpRes = await importVideosFromMtpPath(rawPath, explicitLocalDest)
    } catch (err) {
      sendError(res, 400, err.message || 'Không thể nhập video từ thiết bị điện thoại')
      return
    }

    const summary = await scanSingleFolder(mtpRes.localDestDir, {
      autoCreateCollection: body.autoCreateCollection !== false,
      targetCollectionId,
      isRescan: false,
    })
    const folders = db.prepare(`SELECT * FROM watch_folders ORDER BY created_at DESC`).all()
    sendJson(res, 200, {
      ...summary,
      fromMtp: true,
      mtpSourcePath: rawPath,
      mtpFoundVideos: mtpRes.foundVideos,
      mtpCopied: mtpRes.copied,
      mtpSkippedExisting: mtpRes.skippedExisting,
      folders,
    })
    return
  }

  const resolvedDir = path.resolve(rawPath)
  let dirStat
  try {
    dirStat = await fsp.stat(resolvedDir)
  } catch {
    sendError(res, 404, 'Không tìm thấy thư mục trên máy tính')
    return
  }

  if (!dirStat.isDirectory()) {
    sendError(res, 400, 'Đường dẫn không phải là một thư mục')
    return
  }

  const summary = await scanSingleFolder(resolvedDir, {
    autoCreateCollection: body.autoCreateCollection !== false,
    targetCollectionId,
    isRescan: Boolean(body.isRescan),
  })
  const folders = db.prepare(`SELECT * FROM watch_folders ORDER BY created_at DESC`).all()
  sendJson(res, 200, { ...summary, folders })
}

async function handleListVideos(url, res) {
  const q = (url.searchParams.get('q') || '').trim()
  const view = url.searchParams.get('view') || 'all'
  const tagId = url.searchParams.get('tag') || ''
  const categoryId = url.searchParams.get('category') || ''
  const collectionId = url.searchParams.get('collection') || ''
  const collectionTagParam = (url.searchParams.get('collectionTag') || '').trim()
  const tagMode = url.searchParams.get('tagMode') === 'any' ? 'any' : 'all'
  const resolution = url.searchParams.get('resolution') || 'all'
  const status = url.searchParams.get('status') || 'all'
  const watchStatus = url.searchParams.get('watchStatus') || 'all'
  const durationFilter = url.searchParams.get('durationFilter') || 'all'
  const includeOffline = url.searchParams.get('includeOffline') === '1'
  const sort = url.searchParams.get('sort') || (collectionId ? 'collection_order' : 'recorded_desc')

  const baseConditions = []
  const baseParams = []

  if (!includeOffline) {
    baseConditions.push(ONLINE_VIDEO_SQL)
  }

  if (view === 'favorites') {
    baseConditions.push('v.is_favorite = 1')
  } else if (view === 'watch_later') {
    baseConditions.push('v.watch_later = 1')
  } else if (view === 'continue') {
    baseConditions.push('v.watch_position > 1 AND v.completed = 0')
  } else if (view === 'recent') {
    baseConditions.push('v.last_watched_at IS NOT NULL')
  }

  if (tagId) {
    baseConditions.push(
      'EXISTS (SELECT 1 FROM video_tags vt WHERE vt.video_id = v.id AND vt.tag_id = ?)',
    )
    baseParams.push(tagId)
  }

  if (collectionId) {
    baseConditions.push(
      'EXISTS (SELECT 1 FROM collection_videos cv WHERE cv.video_id = v.id AND cv.collection_id = ?)',
    )
    baseParams.push(collectionId)

    const cTagIds = collectionTagParam
      ? collectionTagParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : []

    if (cTagIds.length > 0) {
      if (tagMode === 'any') {
        const placeholders = cTagIds.map(() => '?').join(', ')
        baseConditions.push(
          `EXISTS (
            SELECT 1 FROM collection_video_tags cvt
            WHERE cvt.collection_id = ? AND cvt.video_id = v.id AND cvt.collection_tag_id IN (${placeholders})
          )`,
        )
        baseParams.push(collectionId, ...cTagIds)
      } else {
        for (const cTagId of cTagIds) {
          baseConditions.push(
            `EXISTS (
              SELECT 1 FROM collection_video_tags cvt
              WHERE cvt.collection_id = ? AND cvt.video_id = v.id AND cvt.collection_tag_id = ?
            )`,
          )
          baseParams.push(collectionId, cTagId)
        }
      }
    }
  }

  if (resolution === '4k') {
    baseConditions.push('v.height >= 2160')
  } else if (resolution === '1080p') {
    baseConditions.push('v.height >= 1080 AND v.height < 2160')
  } else if (resolution === '720p') {
    baseConditions.push('v.height >= 720 AND v.height < 1080')
  } else if (resolution === 'sd') {
    baseConditions.push('v.height > 0 AND v.height < 720')
  }

  // Curation / unedited status filters
  if (status === 'uncategorized') {
    baseConditions.push("(v.category_id IS NULL OR v.category_id = '' OR v.category_id = 'other')")
  } else if (status === 'untagged') {
    baseConditions.push(`(
      NOT EXISTS (SELECT 1 FROM video_tags vt WHERE vt.video_id = v.id)
      AND NOT EXISTS (SELECT 1 FROM collection_video_tags cvt WHERE cvt.video_id = v.id)
    )`)
  } else if (status === 'no_collection') {
    baseConditions.push(
      'NOT EXISTS (SELECT 1 FROM collection_videos cv WHERE cv.video_id = v.id)',
    )
  } else if (status === 'unsynced') {
    baseConditions.push('v.last_synced_at IS NULL')
  } else if (status === 'no_series') {
    baseConditions.push("trim(COALESCE(v.series_name, '')) = ''")
  } else if (status === 'from_iphone') {
    baseConditions.push(
      "(trim(COALESCE(v.phone_asset_name, '')) != '' OR EXISTS (SELECT 1 FROM phone_album_synced pas WHERE pas.video_id = v.id))",
    )
  } else if (status === 'needs_attention') {
    baseConditions.push(`(
      (v.category_id IS NULL OR v.category_id = '' OR v.category_id = 'other')
      OR (
        NOT EXISTS (SELECT 1 FROM video_tags vt WHERE vt.video_id = v.id)
        AND NOT EXISTS (SELECT 1 FROM collection_video_tags cvt WHERE cvt.video_id = v.id)
      )
      OR NOT EXISTS (SELECT 1 FROM collection_videos cv WHERE cv.video_id = v.id)
    )`)
  }

  // Watch progress filters
  if (watchStatus === 'unwatched') {
    baseConditions.push('v.watch_count = 0 AND v.watch_position <= 1 AND v.completed = 0')
  } else if (watchStatus === 'in_progress') {
    baseConditions.push('v.watch_position > 1 AND v.completed = 0')
  } else if (watchStatus === 'completed') {
    baseConditions.push('v.completed = 1')
  }

  // Duration bucket filters
  if (durationFilter === 'short') {
    baseConditions.push('v.duration > 0 AND v.duration < 300')
  } else if (durationFilter === 'medium') {
    baseConditions.push('v.duration >= 300 AND v.duration <= 1800')
  } else if (durationFilter === 'long') {
    baseConditions.push('v.duration > 1800')
  }

  if (q) {
    const like = `%${q}%`
    baseConditions.push(`(
      v.title LIKE ? OR
      v.author LIKE ? OR
      v.description LIKE ? OR
      v.series_name LIKE ? OR
      v.filename LIKE ? OR
      EXISTS (
        SELECT 1 FROM categories cat
        WHERE cat.id = v.category_id AND (cat.name LIKE ? OR cat.short_label LIKE ?)
      ) OR
      EXISTS (
        SELECT 1 FROM video_tags vt
        INNER JOIN tags t ON t.id = vt.tag_id
        WHERE vt.video_id = v.id AND t.name LIKE ?
      ) OR
      EXISTS (
        SELECT 1 FROM collection_video_tags cvt
        INNER JOIN collection_tags ct ON ct.id = cvt.collection_tag_id
        WHERE cvt.video_id = v.id AND ct.name LIKE ?
      ) OR
      EXISTS (
        SELECT 1 FROM bookmarks b
        WHERE b.video_id = v.id AND (b.label LIKE ? OR b.note LIKE ?)
      )
    )`)
    baseParams.push(like, like, like, like, like, like, like, like, like, like, like)
  }

  // Compute category tab counts for the current scope (before applying ?category filter)
  const baseWhere = baseConditions.length > 0 ? `WHERE ${baseConditions.join(' AND ')}` : ''
  const catCountRows = db
    .prepare(
      `SELECT v.category_id AS categoryId, COUNT(*) AS cnt
       FROM videos v ${baseWhere}
       GROUP BY v.category_id`,
    )
    .all(...baseParams)
  const categoryCounts = {}
  let scopeTotal = 0
  for (const r of catCountRows) {
    categoryCounts[r.categoryId || 'other'] = r.cnt
    scopeTotal += r.cnt
  }

  const conditions = [...baseConditions]
  const params = [...baseParams]
  if (categoryId && categoryId !== 'all') {
    conditions.push('v.category_id = ?')
    params.push(categoryId)
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  let orderBy
  if (collectionId && sort === 'collection_order') {
    orderBy =
      '(SELECT cv.position FROM collection_videos cv WHERE cv.video_id = v.id AND cv.collection_id = ?) ASC, v.created_at DESC'
    params.push(collectionId)
  } else if (view === 'continue' || view === 'recent') {
    orderBy = 'v.last_watched_at DESC'
  } else {
    switch (sort) {
      case 'created_desc':
        orderBy = 'v.created_at DESC'
        break
      case 'created_asc':
        orderBy = 'v.created_at ASC'
        break
      case 'updated_desc':
        orderBy = 'v.updated_at DESC'
        break
      case 'recorded_asc':
        orderBy = 'v.recorded_at ASC'
        break
      case 'title_asc':
        orderBy = 'lower(v.title) ASC'
        break
      case 'title_desc':
        orderBy = 'lower(v.title) DESC'
        break
      case 'duration_desc':
        orderBy = 'v.duration DESC'
        break
      case 'duration_asc':
        orderBy = 'CASE WHEN v.duration > 0 THEN 0 ELSE 1 END ASC, v.duration ASC'
        break
      case 'size_desc':
        orderBy = 'v.file_size DESC'
        break
      case 'size_asc':
        orderBy = 'v.file_size ASC'
        break
      case 'rating_desc':
        orderBy = 'v.rating DESC, v.recorded_at DESC'
        break
      case 'watch_count_desc':
        orderBy = 'v.watch_count DESC, v.last_watched_at DESC'
        break
      default:
        orderBy = 'v.recorded_at DESC, v.created_at DESC'
    }
  }

  const rows = db.prepare(`SELECT v.* FROM videos v ${whereClause} ORDER BY ${orderBy}`).all(...params)
  let videos = rows.map((row) => hydrateVideo(row, { collectionId }))
  if (!includeOffline) {
    videos = videos.filter((v) => !v.isVolumeOffline)
  }

  sendJson(res, 200, {
    videos,
    scopeTotal,
    categoryCounts,
    stats: getLibraryStats(),
  })
}

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const pathname = url.pathname
  const method = req.method || 'GET'

  // Media streaming & static asset routes
  if (pathname.startsWith('/media/video/') && (method === 'GET' || method === 'HEAD')) {
    const id = decodeURIComponent(pathname.slice('/media/video/'.length))
    const row = db.prepare(`SELECT storage_path, mime_type FROM videos WHERE id = ?`).get(id)
    if (!row) {
      sendError(res, 404, 'Video không tồn tại')
      return
    }
    streamVideoWithRange(req, res, row.storage_path, row.mime_type)
    return
  }

  if (pathname.startsWith('/media/thumb/') && method === 'GET') {
    const full = safeResolveInDir(THUMBS_DIR, pathname.slice('/media/thumb/'.length))
    if (!full || !fs.existsSync(full)) {
      res.writeHead(404)
      res.end()
      return
    }
    const ext = path.extname(full).toLowerCase()
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=86400',
    })
    fs.createReadStream(full).pipe(res)
    return
  }

  if (pathname.startsWith('/media/subtitle/') && method === 'GET') {
    const full = safeResolveInDir(SUBTITLES_DIR, pathname.slice('/media/subtitle/'.length))
    if (!full || !fs.existsSync(full)) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    })
    fs.createReadStream(full).pipe(res)
    return
  }

  // Server-Sent Events (SSE) for real-time folder watcher updates
  if (pathname === '/api/events' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })
    res.write(`data: ${JSON.stringify({ type: 'connected', watcherCount: liveWatcher.getActiveCount() })}\n\n`)
    sseClients.add(res)
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n')
      } catch {
        clearInterval(keepAlive)
        sseClients.delete(res)
      }
    }, 25000)
    req.on('close', () => {
      clearInterval(keepAlive)
      sseClients.delete(res)
    })
    return
  }

  // API routes
  if (pathname === '/api/health' && method === 'GET') {
    const tools = await detectMediaTools()
    const phoneDeleteQueueCount =
      db.prepare(`SELECT COUNT(*) AS c FROM phone_delete_queue`).get()?.c || 0
    const phoneAlbumQueueCount =
      db.prepare(`SELECT COUNT(*) AS c FROM phone_album_queue`).get()?.c || 0
    sendJson(res, 200, {
      status: 'ok',
      app: 'Chronotheca',
      tools,
      watcherCount: liveWatcher.getActiveCount(),
      phoneDeleteQueueCount,
      phoneAlbumQueueCount,
      stats: getLibraryStats(),
    })
    return
  }

  // Persistent App Settings (e.g. default destination drive/folder for incoming iPhone videos)
  if (pathname === '/api/settings' && method === 'GET') {
    sendJson(res, 200, { settings: getParsedAppSettings() })
    return
  }

  if (pathname === '/api/settings' && method === 'PATCH') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }

    if (typeof body.iphoneDefaultDestDir === 'string') {
      const rawDir = body.iphoneDefaultDestDir.trim()
      if (rawDir) {
        const resolved = path.resolve(rawDir)
        let st
        try {
          st = await fsp.stat(resolved)
        } catch {
          sendError(res, 400, `Không tìm thấy thư mục trên máy tính: ${resolved}`)
          return
        }
        if (!st.isDirectory()) {
          sendError(res, 400, 'Đường dẫn đích phải là một thư mục hợp lệ')
          return
        }
        setAppSetting('iphone_default_dest_dir', resolved)
        recordRecentArchiveDir(resolved)
      } else {
        setAppSetting('iphone_default_dest_dir', '')
      }
    }

    if (typeof body.iphoneDefaultOrganize === 'string') {
      const org = ['flat', 'year_month', 'category'].includes(body.iphoneDefaultOrganize)
        ? body.iphoneDefaultOrganize
        : 'flat'
      setAppSetting('iphone_default_organize', org)
    }

    const settings = getParsedAppSettings()
    broadcastEvent({ type: 'settings-updated' })
    sendJson(res, 200, { ok: true, settings })
    return
  }

  // Transfer (Move & Relink) or Backup Copy 1..N videos to ANY arbitrary drive/folder (D:, E:, USB G:, NAS...)
  if (pathname === '/api/videos/transfer-to-folder' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }

    const videoIds = Array.isArray(body.videoIds)
      ? [...new Set(body.videoIds.map((v) => String(v || '').trim()).filter(Boolean))]
      : []
    const rawDestDir = String(body.destDir || '').trim()
    const mode = body.mode === 'copy' ? 'copy' : 'move'
    const organizeBy = ['flat', 'year_month', 'category'].includes(body.organizeBy)
      ? body.organizeBy
      : 'flat'

    if (videoIds.length === 0) {
      sendError(res, 400, 'Vui lòng chọn ít nhất 1 video')
      return
    }
    if (!rawDestDir) {
      sendError(res, 400, 'Vui lòng chọn thư mục đích trên ổ đĩa')
      return
    }

    const resolvedBaseDest = path.resolve(rawDestDir)
    let baseStat
    try {
      baseStat = await fsp.stat(resolvedBaseDest)
    } catch {
      sendError(res, 400, `Không tìm thấy thư mục đích: ${resolvedBaseDest}`)
      return
    }
    if (!baseStat.isDirectory()) {
      sendError(res, 400, 'Đường dẫn đích không phải là thư mục')
      return
    }

    const now = new Date().toISOString()
    let transferredCount = 0
    let skippedAlreadyInPlace = 0
    let sidecarsTransferred = 0
    let freedBytes = 0
    const failed = []

    const updateMovedStmt = db.prepare(
      `UPDATE videos
       SET storage_path = ?, filename = ?, source_type = 'linked',
           volume_serial = ?, volume_rel_path = ?, updated_at = ?
       WHERE id = ?`,
    )

    for (const vid of videoIds) {
      const row = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(vid)
      if (!row) continue
      const catName = getCategoryById(row.category_id || 'other').name

      try {
        const finalDestDir = await resolveOrganizedDestDir(resolvedBaseDest, organizeBy, {
          recordedAt: row.recorded_at,
          categoryName: catName,
        })

        if (mode === 'copy') {
          const resCopy = await copyVideoFileToFolder({
            videoRow: row,
            destFolderPath: finalDestDir,
            preferredFilename: row.filename || '',
            liveWatcher,
          })
          if (resCopy.copied) {
            transferredCount += 1
            sidecarsTransferred += resCopy.sidecarsCopied || 0
          } else {
            failed.push({ id: vid, title: row.title, error: 'Không tìm thấy tệp gốc để sao lưu' })
          }
        } else {
          const resMove = await moveVideoFileToFolder({
            videoRow: row,
            destFolderPath: finalDestDir,
            preferredFilename: row.filename || '',
            liveWatcher,
          })
          if (resMove.moved) {
            const volInfo = volumeMonitor.getVolumeInfoForPath(resMove.newPath)
            updateMovedStmt.run(
              resMove.newPath,
              resMove.newFilename,
              volInfo.volumeSerial,
              volInfo.volumeRelPath,
              now,
              vid,
            )
            transferredCount += 1
            sidecarsTransferred += resMove.sidecarsMoved || 0
            freedBytes += Number(row.file_size) || 0
          } else if (resMove.skippedReason === 'already-in-dest') {
            skippedAlreadyInPlace += 1
          } else {
            failed.push({ id: vid, title: row.title, error: 'Không tìm thấy tệp gốc trên ổ đĩa' })
          }
        }
      } catch (err) {
        failed.push({ id: vid, title: row.title, error: err.message || 'Chuyển tệp thất bại' })
      }
    }

    const recentArchiveDirs = recordRecentArchiveDir(resolvedBaseDest)
    if (mode === 'move' && transferredCount > 0) {
      broadcastEvent({ type: 'video-updated', count: transferredCount })
    }

    sendJson(res, 200, {
      ok: true,
      mode,
      organizeBy,
      destDir: resolvedBaseDest,
      transferredCount,
      skippedAlreadyInPlace,
      sidecarsTransferred,
      freedBytes,
      failed,
      recentArchiveDirs,
    })
    return
  }

  if (pathname === '/api/export' && method === 'GET') {
    const videos = db.prepare(`SELECT * FROM videos ORDER BY recorded_at DESC`).all().map((r) => hydrateVideoDetail(r))
    const collections = db.prepare(`SELECT * FROM collections ORDER BY created_at DESC`).all()
    const collectionTags = db.prepare(`SELECT * FROM collection_tags ORDER BY created_at DESC`).all()
    const collectionVideoTags = db.prepare(`SELECT * FROM collection_video_tags`).all()
    const body = JSON.stringify(
      {
        app: 'Chronotheca',
        exportedAt: new Date().toISOString(),
        videos,
        collections,
        collectionTags,
        collectionVideoTags,
      },
      null,
      2,
    )
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="chronotheca-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    })
    res.end(body)
    return
  }

  // Duplicate scanner & smart merge-delete cleaner
  if (pathname === '/api/duplicates' && method === 'GET') {
    const includeDiskFolders = url.searchParams.get('includeDisk') !== 'false'
    const report = await scanLibraryDuplicates({ includeDiskFolders })
    sendJson(res, 200, report)
    return
  }

  if (pathname === '/api/duplicates/resolve' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const actions = Array.isArray(body.actions) ? body.actions : []
    const deleteFiles = Boolean(body.deleteFiles)
    const mergeMetadata = body.mergeMetadata !== false

    let removedLibraryCount = 0
    let removedDiskCount = 0
    let freedBytes = 0
    const failed = []

    for (const act of actions) {
      const keepVideoId = typeof act.keepVideoId === 'string' ? act.keepVideoId : ''
      const removeVideoIds = Array.isArray(act.removeVideoIds) ? act.removeVideoIds.filter(Boolean) : []
      const removeDiskPaths = Array.isArray(act.removeDiskPaths) ? act.removeDiskPaths.filter(Boolean) : []

      for (const vid of removeVideoIds) {
        if (vid === keepVideoId) continue
        try {
          const row = db.prepare(`SELECT file_size FROM videos WHERE id = ?`).get(vid)
          if (mergeMetadata && keepVideoId) {
            mergeVideoMetadataBeforeDelete(keepVideoId, vid)
          }
          const result = await deleteSingleVideoRecord(vid, { deleteOriginal: deleteFiles })
          if (result.deleted) {
            removedLibraryCount += 1
            if (result.deletedOriginalFile && row?.file_size) {
              freedBytes += Number(row.file_size) || 0
            }
          }
        } catch (err) {
          failed.push({ id: vid, error: err.message })
        }
      }

      if (deleteFiles) {
        for (const diskPath of removeDiskPaths) {
          try {
            const resolved = path.resolve(diskPath)
            if (!fs.existsSync(resolved)) continue
            const st = await fsp.stat(resolved)
            liveWatcher.suppressTemporarily(resolved, 4500)
            const resDel = await deleteOriginalFileOnDisk(resolved)
            if (resDel.removed) {
              removedDiskCount += 1
              freedBytes += Number(st.size) || 0
            }
          } catch (err) {
            failed.push({ path: diskPath, error: err.message })
          }
        }
      }
    }

    sendJson(res, 200, {
      removedLibraryCount,
      removedDiskCount,
      freedBytes,
      failed,
    })
    return
  }

  if (pathname === '/api/files/reveal-path' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const target = typeof body.filePath === 'string' ? path.resolve(body.filePath) : ''
    if (!target || !fs.existsSync(target)) {
      sendError(res, 404, 'Không tìm thấy tệp trên ổ đĩa')
      return
    }
    revealFileInOs(target)
    sendJson(res, 200, { revealed: true })
    return
  }

  if (pathname === '/api/videos' && method === 'GET') {
    await handleListVideos(url, res)
    return
  }

  if (pathname === '/api/videos/upload' && method === 'POST') {
    await handleUploadVideo(req, res, url)
    return
  }

  // Dedicated zero-friction endpoint for iOS Shortcuts (supports both File body & Form multipart)
  if (pathname === '/api/mobile/shortcut-upload' && method === 'POST') {
    await handleMobileShortcutUpload(req, res, url)
    return
  }

  // Two-way iPhone Delete Sync Queue (videos deleted on Chronotheca Web waiting to be removed from iPhone Photos)
  if (pathname === '/api/mobile/delete-queue' && method === 'GET') {
    const rows = db
      .prepare(`SELECT * FROM phone_delete_queue ORDER BY created_at DESC`)
      .all()
    const names = rows.map((r) => r.phone_asset_name)
    sendJson(res, 200, {
      count: rows.length,
      names,
      text: names.join('\n'),
      items: rows.map((r) => ({
        id: r.id,
        videoTitle: r.video_title,
        phoneAssetName: r.phone_asset_name,
        fileSize: r.file_size,
        recordedAt: r.recorded_at,
        createdAt: r.created_at,
      })),
    })
    return
  }

  if (pathname === '/api/mobile/delete-queue/ack' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch {
      body = {}
    }
    let cleared = 0
    if (Array.isArray(body.ids) && body.ids.length > 0) {
      const del = db.prepare(`DELETE FROM phone_delete_queue WHERE id = ?`)
      for (const id of body.ids) {
        cleared += del.run(String(id)).changes || 0
      }
    } else if (Array.isArray(body.names) && body.names.length > 0) {
      const del = db.prepare(`DELETE FROM phone_delete_queue WHERE lower(phone_asset_name) = lower(?)`)
      for (const nm of body.names) {
        cleared += del.run(String(nm)).changes || 0
      }
    } else {
      cleared = db.prepare(`DELETE FROM phone_delete_queue`).run().changes || 0
    }
    broadcastEvent({ type: 'phone-delete-queue-updated' })
    sendJson(res, 200, { ok: true, cleared })
    return
  }

  const deleteQueueItemMatch = pathname.match(/^\/api\/mobile\/delete-queue\/([^/]+)$/)
  if (deleteQueueItemMatch && method === 'DELETE') {
    const itemId = decodeURIComponent(deleteQueueItemMatch[1])
    db.prepare(`DELETE FROM phone_delete_queue WHERE id = ?`).run(itemId)
    broadcastEvent({ type: 'phone-delete-queue-updated' })
    sendJson(res, 200, { ok: true })
    return
  }

  // Multi-Album iPhone Photos Sync (Chronotheca -> iPhone Photos Albums, 1 video in many albums, 2-layer deduplication)
  if (pathname === '/api/mobile/album-queue' && method === 'GET') {
    const hostHeader = req.headers.host || `127.0.0.1:${PORT}`
    const rows = db
      .prepare(
        `SELECT q.id, q.video_id, q.album_name, q.created_at,
                v.title, v.filename, v.phone_asset_name, v.file_size, v.storage_path
         FROM phone_album_queue q
         INNER JOIN videos v ON v.id = q.video_id
         ORDER BY q.created_at ASC`,
      )
      .all()

    // Group by videoId so iOS Shortcut fetches/locates each video ONCE and links it into ALL target albums (0 duplicate files!)
    const groupMap = new Map()
    for (const r of rows) {
      if (!groupMap.has(r.video_id)) {
        const stem = (r.phone_asset_name || '').trim() || path.parse(r.filename || r.title || '').name
        groupMap.set(r.video_id, {
          videoId: r.video_id,
          title: r.title,
          filename: r.filename,
          assetName: stem,
          isFromPhone: Boolean(r.phone_asset_name && r.phone_asset_name.trim()),
          fileSize: r.file_size || 0,
          downloadUrl: `http://${hostHeader}/api/mobile/album-file/${encodeURIComponent(r.video_id)}`,
          albums: [],
          queueIds: [],
        })
      }
      const grp = groupMap.get(r.video_id)
      if (!grp.albums.some((a) => a.toLowerCase() === r.album_name.toLowerCase())) {
        grp.albums.push(r.album_name)
      }
      grp.queueIds.push(r.id)
    }

    const phoneAlbums = db
      .prepare(`SELECT name, source, updated_at AS updatedAt FROM phone_albums ORDER BY lower(name) ASC`)
      .all()

    const knownAlbums = db
      .prepare(
        `SELECT DISTINCT album_name FROM (
           SELECT name AS album_name FROM phone_albums
           UNION
           SELECT album_name FROM phone_album_queue
           UNION
           SELECT album_name FROM phone_album_synced
         ) ORDER BY lower(album_name) ASC`,
      )
      .all()
      .map((r) => r.album_name)

    sendJson(res, 200, {
      count: rows.length,
      videoCount: groupMap.size,
      groups: Array.from(groupMap.values()),
      phoneAlbums,
      knownAlbums,
      items: rows.map((r) => ({
        id: r.id,
        videoId: r.video_id,
        videoTitle: r.title,
        filename: r.filename,
        phoneAssetName: r.phone_asset_name || '',
        albumName: r.album_name,
        createdAt: r.created_at,
      })),
    })
    return
  }

  if (pathname === '/api/mobile/album-queue' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds)
      ? [...new Set(body.videoIds.map((v) => String(v || '').trim()).filter(Boolean))]
      : []
    const rawAlbums = Array.isArray(body.albums)
      ? body.albums
      : typeof body.albumName === 'string'
        ? [body.albumName]
        : []
    const albums = []
    const seenAlbumLower = new Set()
    for (const raw of rawAlbums) {
      const clean = String(raw || '').trim()
      if (!clean) continue
      const key = clean.toLowerCase()
      if (seenAlbumLower.has(key)) continue
      seenAlbumLower.add(key)
      albums.push(clean)
    }

    if (videoIds.length === 0 || albums.length === 0) {
      sendError(res, 400, 'Vui lòng chọn ít nhất 1 video và 1 tên Album trên iPhone')
      return
    }

    const forceResync = Boolean(body.forceResync)
    const now = new Date().toISOString()
    let queuedCount = 0
    let skippedAlreadySynced = 0
    let skippedAlreadyQueued = 0

    for (const vid of videoIds) {
      const vRow = db.prepare(`SELECT id FROM videos WHERE id = ?`).get(vid)
      if (!vRow) continue
      for (const albumName of albums) {
        const inQueue = db
          .prepare(
            `SELECT id FROM phone_album_queue WHERE video_id = ? AND lower(album_name) = lower(?)`,
          )
          .get(vid, albumName)
        if (inQueue) {
          skippedAlreadyQueued += 1
          continue
        }
        if (!forceResync) {
          const alreadySynced = db
            .prepare(
              `SELECT video_id FROM phone_album_synced WHERE video_id = ? AND lower(album_name) = lower(?)`,
            )
            .get(vid, albumName)
          if (alreadySynced) {
            skippedAlreadySynced += 1
            continue
          }
        }
        db.prepare(
          `INSERT INTO phone_album_queue (id, video_id, album_name, created_at) VALUES (?, ?, ?, ?)`,
        ).run(crypto.randomUUID(), vid, albumName, now)
        queuedCount += 1
      }
    }

    const pendingCount = db.prepare(`SELECT COUNT(*) AS c FROM phone_album_queue`).get()?.c || 0
    if (queuedCount > 0) {
      broadcastEvent({ type: 'phone-album-queue-updated', pendingCount })
    }
    sendJson(res, 200, {
      ok: true,
      queuedCount,
      skippedAlreadySynced,
      skippedAlreadyQueued,
      pendingCount,
    })
    return
  }

  if (pathname === '/api/mobile/album-queue/ack' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch {
      body = {}
    }
    const now = new Date().toISOString()
    const markSynced = db.prepare(
      `INSERT OR REPLACE INTO phone_album_synced (video_id, album_name, synced_at) VALUES (?, ?, ?)`,
    )
    let rowsToAck
    if (Array.isArray(body.ids) && body.ids.length > 0) {
      const placeholders = body.ids.map(() => '?').join(', ')
      rowsToAck = db
        .prepare(`SELECT id, video_id, album_name FROM phone_album_queue WHERE id IN (${placeholders})`)
        .all(...body.ids.map(String))
    } else if (body.videoId) {
      rowsToAck = db
        .prepare(`SELECT id, video_id, album_name FROM phone_album_queue WHERE video_id = ?`)
        .all(String(body.videoId))
    } else {
      rowsToAck = db.prepare(`SELECT id, video_id, album_name FROM phone_album_queue`).all()
    }

    const skipRecordSynced = Boolean(body.cancelOnly)
    const delStmt = db.prepare(`DELETE FROM phone_album_queue WHERE id = ?`)
    for (const r of rowsToAck) {
      if (!skipRecordSynced) {
        markSynced.run(r.video_id, r.album_name, now)
      }
      delStmt.run(r.id)
    }

    broadcastEvent({ type: 'phone-album-queue-updated' })
    sendJson(res, 200, { ok: true, cleared: rowsToAck.length })
    return
  }

  const albumQueueItemMatch = pathname.match(/^\/api\/mobile\/album-queue\/([^/]+)$/)
  if (albumQueueItemMatch && method === 'DELETE') {
    const itemId = decodeURIComponent(albumQueueItemMatch[1])
    db.prepare(`DELETE FROM phone_album_queue WHERE id = ?`).run(itemId)
    broadcastEvent({ type: 'phone-album-queue-updated' })
    sendJson(res, 200, { ok: true })
    return
  }

  const albumFileMatch = pathname.match(/^\/api\/mobile\/album-file\/([^/]+)$/)
  if (albumFileMatch && (method === 'GET' || method === 'HEAD')) {
    const vid = decodeURIComponent(albumFileMatch[1])
    const row = db
      .prepare(`SELECT storage_path, filename, mime_type FROM videos WHERE id = ?`)
      .get(vid)
    if (!row || !row.storage_path || !fs.existsSync(row.storage_path)) {
      sendError(res, 404, 'Không tìm thấy tệp video trên máy tính')
      return
    }
    const stat = fs.statSync(row.storage_path)
    const dlName = row.filename || path.basename(row.storage_path)
    const asciiFallback = dlName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '')
    res.writeHead(200, {
      'Content-Type': row.mime_type || getMimeType(row.storage_path),
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(dlName)}`,
    })
    if (method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(row.storage_path).pipe(res)
    return
  }

  // Real iPhone Photos Album Directory Sync (lets user pick exact iPhone Albums with 0 typos!)
  if (pathname === '/api/mobile/phone-albums' && method === 'GET') {
    const albums = db
      .prepare(`SELECT name, source, updated_at AS updatedAt FROM phone_albums ORDER BY lower(name) ASC`)
      .all()
    sendJson(res, 200, {
      albums,
      names: albums.map((a) => a.name),
      count: albums.length,
    })
    return
  }

  if (pathname === '/api/mobile/phone-albums' && method === 'POST') {
    const chunks = []
    let totalBytes = 0
    for await (const chunk of req) {
      totalBytes += chunk.length
      if (totalBytes > 2 * 1024 * 1024) {
        sendError(res, 413, 'Danh sách Album quá lớn')
        return
      }
      chunks.push(chunk)
    }
    const rawText = Buffer.concat(chunks).toString('utf8').trim()

    let source = 'iphone'
    let replaceSource = false
    const rawNames = []
    const pushVal = (val) => {
      if (Array.isArray(val)) {
        for (const item of val) pushVal(item)
      } else if (typeof val === 'string') {
        for (const line of val.split(/\r?\n/)) {
          const clean = line.trim()
          if (clean) rawNames.push(clean)
        }
      }
    }

    if (rawText) {
      let parsedJson = null
      if (rawText.startsWith('{') || rawText.startsWith('[')) {
        try {
          parsedJson = JSON.parse(rawText)
        } catch {
          parsedJson = null
        }
      }
      if (parsedJson !== null) {
        if (Array.isArray(parsedJson)) {
          pushVal(parsedJson)
        } else if (typeof parsedJson === 'object') {
          if (parsedJson.source === 'manual') source = 'manual'
          if (parsedJson.replace === true) replaceSource = true
          pushVal(parsedJson.albums ?? parsedJson.names ?? parsedJson.name ?? parsedJson.text ?? '')
        }
      } else {
        pushVal(rawText)
      }
    }

    const BUILTIN_IOS_ALBUMS = new Set([
      'recents',
      'recent',
      'gần đây',
      'all photos',
      'tất cả ảnh',
      'videos',
      'video',
      'favorites',
      'favourites',
      'mục ưa thích',
      'ưa thích',
      'recently deleted',
      'đã xóa gần đây',
      'hidden',
      'bị ẩn',
      'screenshots',
      'ảnh màn hình',
      'selfies',
      'ảnh tự chụp',
      'live photos',
      'slo-mo',
      'quay chậm',
      'time-lapse',
      'bursts',
      'loạt ảnh',
      'panoramas',
      'ảnh toàn cảnh',
      'portraits',
      'chân dung',
      'cinematic',
      'điện ảnh',
      'animated',
      'hoạt hình',
      'screen recordings',
      'bản ghi màn hình',
      'raw',
      'spatial',
      'không gian',
      'recently saved',
      'đã lưu gần đây',
      'imports',
      'mục nhập',
      'utilities',
      'tiện ích',
    ])

    const uniqueNames = []
    const seenLower = new Set()
    for (const nm of rawNames) {
      const lower = nm.toLowerCase()
      if (BUILTIN_IOS_ALBUMS.has(lower) || seenLower.has(lower)) continue
      seenLower.add(lower)
      uniqueNames.push(nm)
    }

    const now = new Date().toISOString()
    if (replaceSource && source === 'iphone' && uniqueNames.length > 0) {
      db.prepare(`DELETE FROM phone_albums WHERE source = 'iphone'`).run()
    }

    const upsert = db.prepare(
      `INSERT INTO phone_albums (name, source, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at`,
    )
    for (const nm of uniqueNames) {
      // Remove case-insensitive duplicate spelling before inserting latest exact iPhone spelling
      db.prepare(`DELETE FROM phone_albums WHERE lower(name) = lower(?) AND name != ?`).run(nm, nm)
      upsert.run(nm, source, now)
    }

    const albums = db
      .prepare(`SELECT name, source, updated_at AS updatedAt FROM phone_albums ORDER BY lower(name) ASC`)
      .all()
    broadcastEvent({ type: 'phone-albums-updated', count: albums.length })
    sendJson(res, 200, {
      ok: true,
      syncedCount: uniqueNames.length,
      totalAlbums: albums.length,
      albums,
    })
    return
  }

  const phoneAlbumDeleteMatch = pathname.match(/^\/api\/mobile\/phone-albums\/([^/]+)$/)
  if (phoneAlbumDeleteMatch && method === 'DELETE') {
    const albumName = decodeURIComponent(phoneAlbumDeleteMatch[1])
    db.prepare(`DELETE FROM phone_albums WHERE lower(name) = lower(?)`).run(albumName)
    broadcastEvent({ type: 'phone-albums-updated' })
    sendJson(res, 200, { ok: true })
    return
  }

  // Native OS File Picker -> directly links real files on disk without copying into data/
  if (pathname === '/api/picker/files' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch {
      body = {}
    }
    try {
      const pickedPaths = await openNativeVideoFilePicker({ initialDir: body.initialDir || '' })
      if (pickedPaths.length === 0) {
        sendJson(res, 200, { cancelled: true, added: 0, skipped: 0, videos: [] })
        return
      }
      const collectionId = typeof body.collectionId === 'string' ? body.collectionId : ''
      const videos = []
      let added = 0
      let skipped = 0
      let upgraded = 0
      for (const filePath of pickedPaths) {
        const result = await indexLocalVideoFile(filePath, { collectionId })
        if (result.status === 'added') {
          added += 1
          videos.push(result.video)
        } else if (result.status === 'upgraded') {
          upgraded += 1
          videos.push(result.video)
        } else if (result.status === 'duplicate') {
          skipped += 1
          videos.push(result.video)
        }
      }
      sendJson(res, 200, { cancelled: false, added, upgraded, skipped, videos })
    } catch (err) {
      sendError(res, 500, err.message || 'Không mở được hộp thoại chọn tệp')
    }
    return
  }

  // Native OS Folder Picker
  if (pathname === '/api/picker/folder' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch {
      body = {}
    }
    try {
      const folderPath = await openNativeFolderPicker({ initialDir: body.initialDir || '' })
      sendJson(res, 200, { cancelled: !folderPath, folderPath })
    } catch (err) {
      sendError(res, 500, err.message || 'Không mở được hộp thoại chọn thư mục')
    }
    return
  }

  // Direct zero-copy import by explicit local paths
  if (pathname === '/api/videos/import-paths' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const paths = Array.isArray(body.paths) ? body.paths.filter(Boolean) : []
    const collectionId = typeof body.collectionId === 'string' ? body.collectionId : ''
    const videos = []
    let added = 0
    let skipped = 0
    let upgraded = 0
    for (const filePath of paths) {
      const result = await indexLocalVideoFile(filePath, { collectionId })
      if (result.status === 'added') {
        added += 1
        videos.push(result.video)
      } else if (result.status === 'upgraded') {
        upgraded += 1
        videos.push(result.video)
      } else if (result.status === 'duplicate') {
        skipped += 1
        videos.push(result.video)
      }
    }
    sendJson(res, 200, { added, upgraded, skipped, videos })
    return
  }

  // Zero-copy resolver for browser Drag-and-Drop: finds the real file on Downloads/Videos/Desktop/etc.
  if (pathname === '/api/videos/resolve-local' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const extraDirs = [
      ...(Array.isArray(body.extraSearchDirs) ? body.extraSearchDirs : []),
      ...getKnownLocalSearchDirs(),
    ]
    const matchedPath = await resolveLocalFilePath({
      filename: body.filename,
      fileSize: body.fileSize,
      headHash: body.headHash || '',
      extraSearchDirs: extraDirs,
      excludeDir: VIDEOS_DIR,
    })

    if (!matchedPath) {
      sendJson(res, 200, { resolved: false })
      return
    }

    const collectionId = typeof body.collectionId === 'string' ? body.collectionId : ''
    const result = await indexLocalVideoFile(matchedPath, { collectionId })
    if (!result.video) {
      sendJson(res, 200, { resolved: false })
      return
    }
    sendJson(res, 200, {
      resolved: true,
      linkedPath: matchedPath,
      duplicate: result.status === 'duplicate',
      upgraded: result.status === 'upgraded',
      video: result.video,
    })
    return
  }

  if (pathname === '/api/videos/cleanup-missing' && method === 'POST') {
    const allRows = db.prepare(`SELECT id, storage_path, volume_serial FROM videos`).all()
    let removed = 0
    for (const row of allRows) {
      // NEVER delete videos belonging to a temporarily unplugged USB/external drive!
      if (volumeMonitor.isPathOnOfflineVolume(row.storage_path, row.volume_serial)) continue
      if (!row.storage_path || !fs.existsSync(row.storage_path)) {
        db.prepare(`DELETE FROM videos WHERE id = ?`).run(row.id)
        removed += 1
      }
    }
    sendJson(res, 200, { removed })
    return
  }

  if (pathname === '/api/videos/batch-rename' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds.filter(Boolean) : []
    const pattern = String(body.pattern || '').trim()
    if (videoIds.length === 0 || !pattern) {
      sendError(res, 400, 'Vui lòng chọn video và nhập mẫu đổi tên')
      return
    }
    const startNumber = Number.isFinite(Number(body.startNumber))
      ? Math.max(0, Math.round(Number(body.startNumber)))
      : 1
    const writeToFile = body.writeToFile !== false
    const syncFilename = body.syncFilename !== false
    const seriesOverride = typeof body.seriesName === 'string' ? body.seriesName.trim() : ''

    const now = new Date().toISOString()
    let renamedCount = 0
    let syncedFilesCount = 0
    const failedIds = []
    const updatedVideos = []

    for (let idx = 0; idx < videoIds.length; idx += 1) {
      const vid = videoIds[idx]
      const existing = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(vid)
      if (!existing) continue

      const seq = startNumber + idx
      const dateStr = (existing.recorded_at || now).slice(0, 10)
      const effectiveSeries = seriesOverride || existing.series_name || ''
      const newTitle = pattern
        .replace(/\{nnn\}/gi, String(seq).padStart(3, '0'))
        .replace(/\{nn\}/gi, String(seq).padStart(2, '0'))
        .replace(/\{n\}/gi, String(seq))
        .replace(/\{name\}/gi, existing.title || '')
        .replace(/\{series\}/gi, effectiveSeries)
        .replace(/\{date\}/gi, dateStr)
        .replace(/\s+/g, ' ')
        .trim()

      if (!newTitle) continue

      let storagePath = existing.storage_path
      let filename = existing.filename
      let lastSyncedAt = existing.last_synced_at
      let fileSize = existing.file_size

      if (writeToFile || syncFilename) {
        liveWatcher.suppressTemporarily(existing.storage_path, 5000)
        const currentTags = db
          .prepare(
            `SELECT t.name FROM tags t INNER JOIN video_tags vt ON vt.tag_id = t.id WHERE vt.video_id = ? ORDER BY t.name ASC`,
          )
          .all(vid)
          .map((t) => t.name)
        const catObj = getCategoryById(existing.category_id || 'other')
        const genreTags =
          catObj.id !== 'other' && !currentTags.includes(catObj.name)
            ? [catObj.name, ...currentTags]
            : currentTags

        try {
          const syncRes = await syncMetadataToOriginalFile({
            storagePath: existing.storage_path,
            title: newTitle,
            author: existing.author || '',
            description: existing.description || '',
            tags: genreTags,
            recordedAt: existing.recorded_at,
            syncFilename,
          })
          if (syncRes.storagePath) {
            liveWatcher.suppressTemporarily(syncRes.storagePath, 5000)
            storagePath = syncRes.storagePath
          }
          if (syncRes.filename) filename = syncRes.filename
          if (syncRes.synced) {
            lastSyncedAt = now
            syncedFilesCount += 1
            try {
              fileSize = (await fsp.stat(storagePath)).size
            } catch {
              // Keep existing fileSize
            }
          }
        } catch {
          failedIds.push(vid)
        }
      }

      db.prepare(
        `UPDATE videos
         SET title = ?, series_name = ?, filename = ?, storage_path = ?, file_size = ?,
             last_synced_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(newTitle, effectiveSeries, filename, storagePath, fileSize, lastSyncedAt, now, vid)

      renamedCount += 1
      const updated = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(vid)
      updatedVideos.push(hydrateVideo(updated))
    }

    sendJson(res, 200, {
      renamedCount,
      syncedFilesCount,
      failedIds,
      videos: updatedVideos,
    })
    return
  }

  if (pathname === '/api/videos/batch-delete' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds.filter(Boolean) : []
    if (videoIds.length === 0) {
      sendError(res, 400, 'Chưa chọn video nào')
      return
    }
    const deleteOriginal = Boolean(body.deleteFile)
    const deleteOnPhone = Boolean(body.deletePhone)
    let deletedCount = 0
    let deletedFilesCount = 0
    let queuedPhoneCount = 0
    let lastMethod = 'kept'
    const failedIds = []

    for (const vid of videoIds) {
      try {
        const result = await deleteSingleVideoRecord(vid, { deleteOriginal, deleteOnPhone })
        if (result.deleted) deletedCount += 1
        if (result.queuedForPhoneDelete) queuedPhoneCount += 1
        if (result.deletedOriginalFile) {
          deletedFilesCount += 1
          lastMethod = result.deleteMethod
        }
      } catch {
        failedIds.push(vid)
      }
    }

    if (deletedCount > 0) {
      broadcastEvent({ type: 'video-deleted', count: deletedCount })
    }

    sendJson(res, 200, {
      deletedCount,
      deletedFilesCount,
      queuedPhoneCount,
      deleteMethod: lastMethod,
      failedIds,
    })
    return
  }

  if (pathname === '/api/videos/batch-update' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds.filter(Boolean) : []
    if (videoIds.length === 0) {
      sendError(res, 400, 'Chưa chọn video nào')
      return
    }
    const now = new Date().toISOString()
    const setParts = ['updated_at = ?']
    const baseValues = [now]

    if (typeof body.categoryId === 'string' && body.categoryId.trim() !== '') {
      setParts.push('category_id = ?')
      baseValues.push(getCategoryById(body.categoryId.trim()).id)
    }
    if (typeof body.seriesName === 'string') {
      setParts.push('series_name = ?')
      baseValues.push(body.seriesName.trim())
    }
    if (typeof body.isFavorite === 'boolean') {
      setParts.push('is_favorite = ?')
      baseValues.push(body.isFavorite ? 1 : 0)
    }
    if (typeof body.watchLater === 'boolean') {
      setParts.push('watch_later = ?')
      baseValues.push(body.watchLater ? 1 : 0)
    }

    if (setParts.length === 1) {
      sendJson(res, 200, { updated: 0 })
      return
    }

    const stmt = db.prepare(`UPDATE videos SET ${setParts.join(', ')} WHERE id = ?`)
    for (const vid of videoIds) {
      stmt.run(...baseValues, vid)
    }
    sendJson(res, 200, { updated: videoIds.length })
    return
  }

  // Categories CRUD
  if (pathname === '/api/categories' && method === 'GET') {
    sendJson(res, 200, { categories: listAllCategories() })
    return
  }

  if (pathname === '/api/categories' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const name = String(body.name || '').trim()
    if (!name) {
      sendError(res, 400, 'Tên loại hình không được để trống')
      return
    }
    const shortLabel = String(body.shortLabel || name).trim().slice(0, 14)
    const color = body.color || '#e48ea6'
    const slug =
      name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/gi, 'd')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `cat-${Date.now()}`
    const existing = db
      .prepare(`SELECT id FROM categories WHERE lower(name) = lower(?) OR id = ?`)
      .get(name, slug)
    const id = existing ? `${slug}-${Date.now().toString(36).slice(-4)}` : slug
    db.prepare(
      `INSERT INTO categories (id, name, short_label, color, sort_order, is_builtin, created_at)
       VALUES (?, ?, ?, ?, 80, 0, ?)`,
    ).run(id, name, shortLabel, color, new Date().toISOString())

    sendJson(res, 201, {
      category: getCategoryById(id),
      categories: listAllCategories(),
    })
    return
  }

  const catDelMatch = pathname.match(/^\/api\/categories\/([^/]+)$/)
  if (catDelMatch && method === 'DELETE') {
    const id = decodeURIComponent(catDelMatch[1])
    const cat = db.prepare(`SELECT is_builtin FROM categories WHERE id = ?`).get(id)
    if (!cat) {
      sendError(res, 404, 'Không tìm thấy loại hình')
      return
    }
    if (cat.is_builtin) {
      sendError(res, 400, 'Không thể xóa loại hình mặc định của hệ thống')
      return
    }
    db.prepare(`UPDATE videos SET category_id = 'other' WHERE category_id = ?`).run(id)
    db.prepare(`DELETE FROM categories WHERE id = ?`).run(id)
    sendJson(res, 200, { deleted: true, categories: listAllCategories() })
    return
  }

  // Match /api/videos/:id[/subroute]
  const videoSubMatch = pathname.match(/^\/api\/videos\/([^/]+)(?:\/([^/]+))?$/)
  if (videoSubMatch) {
    const videoId = decodeURIComponent(videoSubMatch[1])
    const subRoute = videoSubMatch[2] || ''
    const collectionContext = url.searchParams.get('collection') || ''

    const existing = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
    if (!existing) {
      sendError(res, 404, 'Không tìm thấy video')
      return
    }

    if (!subRoute && method === 'GET') {
      sendJson(res, 200, { video: hydrateVideoDetail(existing, { collectionId: collectionContext }) })
      return
    }

    if (!subRoute && method === 'PATCH') {
      let body
      try {
        body = await readJsonBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }

      const now = new Date().toISOString()
      const title =
        typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title
      const author = typeof body.author === 'string' ? body.author.trim() : existing.author || ''
      const description =
        typeof body.description === 'string' ? body.description : existing.description
      const categoryId =
        typeof body.categoryId === 'string' && body.categoryId.trim()
          ? getCategoryById(body.categoryId.trim()).id
          : existing.category_id || 'other'
      const seriesName =
        typeof body.seriesName === 'string'
          ? body.seriesName.trim()
          : existing.series_name || ''
      const recordedAt =
        typeof body.recordedAt === 'string' && !Number.isNaN(Date.parse(body.recordedAt))
          ? new Date(body.recordedAt).toISOString()
          : existing.recorded_at
      const isFavorite =
        typeof body.isFavorite === 'boolean' ? (body.isFavorite ? 1 : 0) : existing.is_favorite
      const watchLater =
        typeof body.watchLater === 'boolean' ? (body.watchLater ? 1 : 0) : existing.watch_later
      const rating =
        typeof body.rating === 'number'
          ? Math.max(0, Math.min(5, Math.round(body.rating)))
          : existing.rating

      if (Array.isArray(body.tags)) {
        setVideoTags(videoId, body.tags)
      }

      let storagePath = existing.storage_path
      let filename = existing.filename
      let lastSyncedAt = existing.last_synced_at
      let fileSize = existing.file_size
      let fileSync = null

      if (body.writeToFile || body.syncFilename) {
        liveWatcher.suppressTemporarily(existing.storage_path, 5000)
        const currentTags = db
          .prepare(
            `SELECT t.name FROM tags t INNER JOIN video_tags vt ON vt.tag_id = t.id WHERE vt.video_id = ? ORDER BY t.name ASC`,
          )
          .all(videoId)
          .map((t) => t.name)

        const catObj = getCategoryById(categoryId)
        const genreTags =
          catObj.id !== 'other' && !currentTags.includes(catObj.name)
            ? [catObj.name, ...currentTags]
            : currentTags

        fileSync = await syncMetadataToOriginalFile({
          storagePath: existing.storage_path,
          sourceType: existing.source_type,
          title,
          author,
          description,
          tags: genreTags,
          recordedAt,
          syncFilename: Boolean(body.syncFilename),
        })

        if (fileSync.storagePath) {
          liveWatcher.suppressTemporarily(fileSync.storagePath, 5000)
          storagePath = fileSync.storagePath
        }
        if (fileSync.filename) filename = fileSync.filename
        if (fileSync.synced) {
          lastSyncedAt = now
          try {
            const st = await fsp.stat(storagePath)
            fileSize = st.size
          } catch {
            // Keep existing fileSize if stat fails
          }
        }
      }

      db.prepare(
        `UPDATE videos
         SET title = ?, author = ?, description = ?, category_id = ?, series_name = ?,
             filename = ?, storage_path = ?, file_size = ?,
             recorded_at = ?, is_favorite = ?, watch_later = ?, rating = ?,
             last_synced_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        title,
        author,
        description,
        categoryId,
        seriesName,
        filename,
        storagePath,
        fileSize,
        recordedAt,
        isFavorite,
        watchLater,
        rating,
        lastSyncedAt,
        now,
        videoId,
      )

      const updated = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
      broadcastEvent({ type: 'video-updated', videoId, title: updated?.title || '' })
      sendJson(res, 200, {
        video: hydrateVideoDetail(updated, { collectionId: collectionContext }),
        fileSync,
      })
      return
    }

    if (!subRoute && method === 'DELETE') {
      const deleteOriginal =
        url.searchParams.get('deleteFile') === 'true' ||
        url.searchParams.get('deleteFile') === '1'
      const deleteOnPhone =
        url.searchParams.get('deletePhone') === 'true' ||
        url.searchParams.get('deletePhone') === '1'
      try {
        const result = await deleteSingleVideoRecord(videoId, { deleteOriginal, deleteOnPhone })
        broadcastEvent({ type: 'video-deleted', videoId })
        sendJson(res, 200, {
          deleted: true,
          id: videoId,
          deletedOriginalFile: result.deletedOriginalFile,
          deleteMethod: result.deleteMethod,
          queuedForPhoneDelete: Boolean(result.queuedForPhoneDelete),
        })
      } catch (err) {
        sendError(
          res,
          500,
          `Không thể xóa tệp gốc trên ổ đĩa (có thể tệp đang được mở ở ứng dụng khác): ${err.message}`,
        )
      }
      return
    }

    if (subRoute === 'relink' && method === 'POST') {
      let body
      try {
        body = await readJsonBody(req)
      } catch {
        body = {}
      }
      let targetPath = typeof body.filePath === 'string' ? body.filePath.trim() : ''
      if (!targetPath) {
        try {
          const picked = await openNativeVideoFilePicker()
          targetPath = picked[0] || ''
        } catch (err) {
          sendError(res, 500, err.message || 'Không mở được hộp thoại chọn tệp')
          return
        }
      }
      if (!targetPath) {
        sendJson(res, 200, { cancelled: true })
        return
      }
      const resolvedTarget = path.resolve(targetPath)
      if (!fs.existsSync(resolvedTarget)) {
        sendError(res, 404, 'Không tìm thấy tệp đã chọn')
        return
      }
      const oldPath = existing.storage_path
      const oldSource = existing.source_type
      const stat = await fsp.stat(resolvedTarget)
      const fileHash = await computeFastFileHash(resolvedTarget)
      db.prepare(
        `UPDATE videos
         SET source_type = 'linked', storage_path = ?, filename = ?, file_size = ?, file_hash = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        resolvedTarget,
        path.basename(resolvedTarget),
        stat.size,
        fileHash,
        new Date().toISOString(),
        videoId,
      )
      // Free up redundant copy in data/videos/ when switching an uploaded copy to its real local file
      if (
        oldSource === 'uploaded' &&
        oldPath &&
        path.resolve(oldPath).startsWith(path.resolve(VIDEOS_DIR)) &&
        path.resolve(oldPath).toLowerCase() !== resolvedTarget.toLowerCase()
      ) {
        await fsp.rm(oldPath, { force: true }).catch(() => {})
      }
      const updated = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
      sendJson(res, 200, {
        cancelled: false,
        freedCopy: oldSource === 'uploaded',
        video: hydrateVideoDetail(updated, { collectionId: collectionContext }),
      })
      return
    }

    if (subRoute === 'reveal' && method === 'POST') {
      if (!existing.storage_path || !fs.existsSync(existing.storage_path)) {
        sendError(res, 404, 'Không tìm thấy tệp trên ổ đĩa')
        return
      }
      revealFileInOs(existing.storage_path)
      sendJson(res, 200, { revealed: true, path: existing.storage_path })
      return
    }

    if (subRoute === 'cover' && method === 'POST') {
      let body
      try {
        body = await readJsonBody(req, 12 * 1024 * 1024)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }
      let saved = null
      try {
        if (body.imageUrl) {
          saved = await downloadRemoteImage(body.imageUrl, THUMBS_DIR, `${videoId}-cover`)
        } else if (body.imageDataUrl) {
          saved = await saveDataUrlImage(
            body.imageDataUrl,
            `${videoId}-cover-${Date.now().toString(36)}`,
          )
        }
      } catch (err) {
        sendError(res, 400, err.message || 'Không thể tải ảnh bìa')
        return
      }
      if (!saved) {
        sendError(res, 400, 'Dữ liệu ảnh bìa không hợp lệ')
        return
      }
      if (existing.thumbnail_file && existing.thumbnail_file !== saved) {
        await fsp.rm(path.join(THUMBS_DIR, existing.thumbnail_file), { force: true }).catch(() => {})
      }
      db.prepare(`UPDATE videos SET thumbnail_file = ?, updated_at = ? WHERE id = ?`).run(
        saved,
        new Date().toISOString(),
        videoId,
      )
      const updated = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
      sendJson(res, 200, {
        video: hydrateVideoDetail(updated, { collectionId: collectionContext }),
      })
      return
    }

    if (subRoute === 'progress' && method === 'POST') {
      let body
      try {
        body = await readJsonBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }

      const position = Math.max(0, Number(body.watchPosition) || 0)
      const duration = Math.max(existing.duration || 0, Number(body.duration) || 0)
      const completed =
        typeof body.completed === 'boolean'
          ? body.completed
          : duration > 10 && position / duration >= 0.94
      const incrementCount = body.incrementCount ? 1 : 0
      const now = new Date().toISOString()

      db.prepare(
        `UPDATE videos
         SET watch_position = ?,
             duration = CASE WHEN ? > 0 THEN ? ELSE duration END,
             completed = ?,
             watch_count = watch_count + ?,
             last_watched_at = ?
         WHERE id = ?`,
      ).run(completed ? 0 : position, duration, duration, completed ? 1 : 0, incrementCount, now, videoId)

      const updated = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
      sendJson(res, 200, { video: hydrateVideo(updated) })
      return
    }

    if (subRoute === 'assets' && method === 'POST') {
      let body
      try {
        body = await readJsonBody(req, 15 * 1024 * 1024)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }

      let thumbnailFile = existing.thumbnail_file
      if (body.thumbnailDataUrl) {
        const saved = await saveDataUrlImage(body.thumbnailDataUrl, `${videoId}-thumb`)
        if (saved) thumbnailFile = saved
      }

      let previewFramesJson = existing.preview_frames_json
      if (Array.isArray(body.previewFramesDataUrls) && body.previewFramesDataUrls.length > 0) {
        const savedFrames = []
        const limited = body.previewFramesDataUrls.slice(0, 8)
        for (let i = 0; i < limited.length; i += 1) {
          const saved = await saveDataUrlImage(limited[i], `${videoId}-frame-${i}`)
          if (saved) savedFrames.push(saved)
        }
        if (savedFrames.length > 0) {
          previewFramesJson = JSON.stringify(savedFrames)
        }
      }

      const duration = Number(body.duration) > 0 ? Number(body.duration) : existing.duration
      const width = Number(body.width) > 0 ? Math.round(Number(body.width)) : existing.width
      const height = Number(body.height) > 0 ? Math.round(Number(body.height)) : existing.height

      db.prepare(
        `UPDATE videos
         SET duration = ?, width = ?, height = ?, thumbnail_file = ?, preview_frames_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        duration,
        width,
        height,
        thumbnailFile,
        previewFramesJson,
        new Date().toISOString(),
        videoId,
      )

      const updated = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
      broadcastEvent({ type: 'video-updated', videoId })
      sendJson(res, 200, { video: hydrateVideoDetail(updated) })
      return
    }

    if (subRoute === 'bookmarks' && method === 'POST') {
      let body
      try {
        body = await readJsonBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }

      const label = String(body.label || '').trim()
      const timeSec = Math.max(0, Number(body.timeSec) || 0)
      if (!label) {
        sendError(res, 400, 'Vui lòng nhập tiêu đề mốc thời gian')
        return
      }

      const bookmarkId = crypto.randomUUID()
      const now = new Date().toISOString()
      db.prepare(
        `INSERT INTO bookmarks (id, video_id, time_sec, label, note, color, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(bookmarkId, videoId, timeSec, label, String(body.note || '').trim(), body.color || '#e48ea6', now)

      const bookmark = db
        .prepare(
          `SELECT id, video_id AS videoId, time_sec AS timeSec, label, note, color, created_at AS createdAt
           FROM bookmarks WHERE id = ?`,
        )
        .get(bookmarkId)
      sendJson(res, 201, { bookmark })
      return
    }

    if (subRoute === 'subtitles' && method === 'POST') {
      const label = decodeURIComponent(
        req.headers['x-subtitle-label'] || url.searchParams.get('label') || 'Phụ đề',
      ).trim()
      const language = (req.headers['x-subtitle-lang'] || url.searchParams.get('lang') || 'vi')
        .toString()
        .slice(0, 10)

      let rawContent
      try {
        rawContent = await readTextBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }

      const vttContent = srtToVtt(rawContent)
      const subId = crypto.randomUUID()
      const fileName = `${videoId}-${subId}.vtt`
      await fsp.writeFile(path.join(SUBTITLES_DIR, fileName), vttContent, 'utf8')

      const now = new Date().toISOString()
      db.prepare(
        `INSERT INTO subtitles (id, video_id, label, language, file_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(subId, videoId, label || 'Phụ đề', language, fileName, now)

      sendJson(res, 201, {
        subtitle: {
          id: subId,
          videoId,
          label: label || 'Phụ đề',
          language,
          fileName,
          url: `/media/subtitle/${encodeURIComponent(fileName)}`,
          createdAt: now,
        },
      })
      return
    }
  }

  // Delete bookmark
  const bookmarkMatch = pathname.match(/^\/api\/bookmarks\/([^/]+)$/)
  if (bookmarkMatch && method === 'DELETE') {
    const id = decodeURIComponent(bookmarkMatch[1])
    db.prepare(`DELETE FROM bookmarks WHERE id = ?`).run(id)
    sendJson(res, 200, { deleted: true, id })
    return
  }

  // Delete subtitle
  const subtitleMatch = pathname.match(/^\/api\/subtitles\/([^/]+)$/)
  if (subtitleMatch && method === 'DELETE') {
    const id = decodeURIComponent(subtitleMatch[1])
    const sub = db.prepare(`SELECT file_name FROM subtitles WHERE id = ?`).get(id)
    if (sub) {
      db.prepare(`DELETE FROM subtitles WHERE id = ?`).run(id)
      await fsp.rm(path.join(SUBTITLES_DIR, sub.file_name), { force: true }).catch(() => {})
    }
    sendJson(res, 200, { deleted: true, id })
    return
  }

  // Network LAN info for Mobile Companion QR code
  if (pathname === '/api/network/info' && method === 'GET') {
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    const hostPortMatch = /:(\d+)$/.exec(hostHeader)
    const activePort = hostPortMatch ? Number(hostPortMatch[1]) : PORT
    const addresses = getLanIpv4Addresses()
    const primary = addresses[0]?.address || ''
    sendJson(res, 200, {
      port: activePort,
      serverPort: PORT,
      primaryIp: primary,
      primaryUrl: primary ? `http://${primary}:${activePort}` : '',
      serverUrl: primary ? `http://${primary}:${PORT}` : '',
      addresses: addresses.map((a) => ({
        name: a.name,
        address: a.address,
        url: `http://${a.address}:${activePort}`,
      })),
    })
    return
  }

  // Tracked removable / local storage volumes status
  if (pathname === '/api/volumes' && method === 'GET') {
    sendJson(res, 200, { volumes: volumeMonitor.getAllTrackedVolumes() })
    return
  }

  // List connected portable MTP devices (iPhone, Android) on Windows
  if (pathname === '/api/mtp/devices' && method === 'GET') {
    try {
      const devices = await listConnectedMtpDevices()
      sendJson(res, 200, { devices })
    } catch (err) {
      sendError(res, 500, err.message || 'Không thể kiểm tra thiết bị điện thoại')
    }
    return
  }

  // Online Metadata & Cover Lookup (Wikipedia VI/EN, TVMaze, iTunes, YouTube oEmbed — zero API key)
  if (pathname === '/api/online/search' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim()
    const type = (url.searchParams.get('type') || 'video').trim()
    if (!q) {
      sendJson(res, 200, { query: '', results: [] })
      return
    }
    try {
      const data = await lookupOnlineMetadata(q, { type })
      sendJson(res, 200, data)
    } catch (err) {
      sendError(res, 502, err.message || 'Không thể tra cứu thông tin trực tuyến')
    }
    return
  }

  // Collections routes
  if (pathname === '/api/collections' && method === 'GET') {
    const rawCollections = db
      .prepare(
        `SELECT c.id, c.name, c.description, c.color,
                c.cover_video_id AS coverVideoId,
                c.cover_image_file AS coverImageFile,
                c.linked_folder_path AS linkedFolderPath,
                c.linked_volume_serial AS linkedVolumeSerial,
                c.created_at AS createdAt, c.updated_at AS updatedAt,
                COUNT(DISTINCT CASE WHEN v.id IS NOT NULL AND ${ONLINE_VIDEO_SQL} THEN cv.video_id END) AS videoCount,
                COUNT(DISTINCT CASE WHEN v.id IS NOT NULL AND NOT (${ONLINE_VIDEO_SQL}) THEN cv.video_id END) AS offlineVideoCount,
                COALESCE(SUM(CASE WHEN ${ONLINE_VIDEO_SQL} THEN v.duration ELSE 0 END), 0) AS totalDuration,
                COALESCE(SUM(CASE WHEN ${ONLINE_VIDEO_SQL} THEN v.file_size ELSE 0 END), 0) AS totalBytes,
                (SELECT COUNT(*) FROM collection_tags ct WHERE ct.collection_id = c.id) AS tagCount
         FROM collections c
         LEFT JOIN collection_videos cv ON cv.collection_id = c.id
         LEFT JOIN videos v ON v.id = cv.video_id
         GROUP BY c.id
         ORDER BY c.created_at DESC`,
      )
      .all()

    const thumbQuery = db.prepare(
      `SELECT v.id, v.thumbnail_file
       FROM collection_videos cv
       JOIN videos v ON v.id = cv.video_id
       WHERE cv.collection_id = ? AND v.thumbnail_file IS NOT NULL AND v.thumbnail_file != ''
       ORDER BY cv.position ASC, v.recorded_at DESC
       LIMIT 12`,
    )
    const coverByIdQuery = db.prepare(`SELECT id, thumbnail_file FROM videos WHERE id = ?`)
    const volQuery = db.prepare(
      `SELECT label, drive_letter AS driveLetter, is_online AS isOnline FROM storage_volumes WHERE volume_serial = ?`,
    )

    const collections = rawCollections.map((col) => {
      let coverUrl = null
      if (col.coverImageFile && fs.existsSync(path.join(THUMBS_DIR, col.coverImageFile))) {
        coverUrl = `/media/thumb/${encodeURIComponent(col.coverImageFile)}`
      } else if (col.coverVideoId) {
        const chosen = coverByIdQuery.get(col.coverVideoId)
        if (chosen?.thumbnail_file && fs.existsSync(path.join(THUMBS_DIR, chosen.thumbnail_file))) {
          coverUrl = `/media/thumb/${encodeURIComponent(chosen.thumbnail_file)}`
        }
      }

      const coverThumbnails = []
      for (const row of thumbQuery.all(col.id)) {
        if (coverThumbnails.length >= 4) break
        if (row.thumbnail_file && fs.existsSync(path.join(THUMBS_DIR, row.thumbnail_file))) {
          coverThumbnails.push(`/media/thumb/${encodeURIComponent(row.thumbnail_file)}`)
        }
      }

      const linkedFolderPath = col.linkedFolderPath || ''
      const linkedVol = col.linkedVolumeSerial ? volQuery.get(col.linkedVolumeSerial) : null
      const isVolumeOffline = Boolean(
        (linkedVol && linkedVol.isOnline === 0) ||
          (col.videoCount === 0 && col.offlineVideoCount > 0),
      )
      const folderExists = Boolean(!isVolumeOffline && linkedFolderPath && fs.existsSync(linkedFolderPath))
      const guard = linkedFolderPath
        ? isProtectedSystemFolder(linkedFolderPath)
        : { protected: false, reason: '' }

      return {
        ...col,
        coverVideoId: col.coverVideoId || '',
        coverImageFile: col.coverImageFile || '',
        linkedFolderPath,
        linkedVolumeSerial: col.linkedVolumeSerial || '',
        linkedVolumeLabel: linkedVol?.label || '',
        linkedVolumeDrive: linkedVol?.driveLetter || '',
        isVolumeOffline,
        folderExists,
        folderProtected: guard.protected,
        folderProtectedReason: guard.reason,
        canRenameFolder: Boolean(linkedFolderPath && folderExists && !guard.protected),
        hasCustomCover: Boolean(coverUrl),
        coverUrl,
        coverThumbnails,
      }
    })

    sendJson(res, 200, { collections })
    return
  }

  if (pathname === '/api/collections' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const name = String(body.name || '').trim()
    if (!name) {
      sendError(res, 400, 'Vui lòng nhập tên bộ sưu tập')
      return
    }
    const duplicate = db
      .prepare(
        `SELECT id, name, description, color, created_at AS createdAt, updated_at AS updatedAt
         FROM collections WHERE lower(trim(name)) = lower(?)`,
      )
      .get(name)
    if (duplicate) {
      if (body.reuseIfExists) {
        sendJson(res, 200, {
          collection: { ...duplicate, videoCount: 0, tagCount: 0 },
          existed: true,
        })
        return
      }
      sendError(res, 409, `Bộ sưu tập "${duplicate.name}" đã tồn tại`)
      return
    }
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    const linkedFolderPath =
      typeof body.linkedFolderPath === 'string' && body.linkedFolderPath.trim()
        ? path.resolve(body.linkedFolderPath.trim())
        : ''
    const colVol = linkedFolderPath
      ? volumeMonitor.getVolumeInfoForPath(linkedFolderPath)
      : { volumeSerial: '', volumeRelPath: '' }
    db.prepare(
      `INSERT INTO collections (id, name, description, color, linked_folder_path, linked_volume_serial, linked_volume_rel_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      name,
      String(body.description || '').trim(),
      body.color || '#e48ea6',
      linkedFolderPath,
      colVol.volumeSerial,
      colVol.volumeRelPath,
      now,
      now,
    )

    sendJson(res, 201, {
      collection: {
        id,
        name,
        description: String(body.description || '').trim(),
        color: body.color || '#e48ea6',
        createdAt: now,
        updatedAt: now,
        videoCount: 0,
        tagCount: 0,
      },
    })
    return
  }

  // Collection tags: GET/POST /api/collections/:id/tags and DELETE /api/collections/:id/tags/:tagId
  const colTagsMatch = pathname.match(/^\/api\/collections\/([^/]+)\/tags(?:\/([^/]+))?$/)
  if (colTagsMatch) {
    const collectionId = decodeURIComponent(colTagsMatch[1])
    const tagIdParam = colTagsMatch[2] ? decodeURIComponent(colTagsMatch[2]) : ''

    const col = db.prepare(`SELECT id FROM collections WHERE id = ?`).get(collectionId)
    if (!col) {
      sendError(res, 404, 'Không tìm thấy bộ sưu tập')
      return
    }

    if (method === 'GET' && !tagIdParam) {
      sendJson(res, 200, { tags: listCollectionTagsWithCounts(collectionId) })
      return
    }

    if (method === 'POST' && !tagIdParam) {
      let body
      try {
        body = await readJsonBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }
      const name = String(body.name || '').trim()
      if (!name) {
        sendError(res, 400, 'Tên tag không được để trống')
        return
      }
      const existingTag = db
        .prepare(
          `SELECT id, collection_id AS collectionId, name, color, created_at AS createdAt
           FROM collection_tags WHERE collection_id = ? AND lower(name) = lower(?)`,
        )
        .get(collectionId, name)
      if (existingTag) {
        sendJson(res, 200, { tag: existingTag, tags: listCollectionTagsWithCounts(collectionId) })
        return
      }
      const id = crypto.randomUUID()
      const color = body.color || '#e48ea6'
      const now = new Date().toISOString()
      db.prepare(
        `INSERT INTO collection_tags (id, collection_id, name, color, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(id, collectionId, name, color, now)

      sendJson(res, 201, {
        tag: { id, collectionId, name, color, createdAt: now, videoCount: 0 },
        tags: listCollectionTagsWithCounts(collectionId),
      })
      return
    }

    if (method === 'DELETE' && tagIdParam) {
      db.prepare(`DELETE FROM collection_tags WHERE id = ? AND collection_id = ?`).run(
        tagIdParam,
        collectionId,
      )
      sendJson(res, 200, { deleted: true, tags: listCollectionTagsWithCounts(collectionId) })
      return
    }
  }

  // Video's collection-scoped tags: PUT /api/collections/:id/videos/:videoId/tags
  const colVideoTagsMatch = pathname.match(/^\/api\/collections\/([^/]+)\/videos\/([^/]+)\/tags$/)
  if (colVideoTagsMatch && method === 'PUT') {
    const collectionId = decodeURIComponent(colVideoTagsMatch[1])
    const videoId = decodeURIComponent(colVideoTagsMatch[2])

    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }

    const inCollection = db
      .prepare(`SELECT 1 FROM collection_videos WHERE collection_id = ? AND video_id = ?`)
      .get(collectionId, videoId)
    if (!inCollection) {
      sendError(res, 400, 'Video chưa nằm trong bộ sưu tập này')
      return
    }

    const now = new Date().toISOString()
    const tagIdsToAssign = new Set(Array.isArray(body.tagIds) ? body.tagIds.filter(Boolean) : [])

    // Optional inline creation of new collection tag(s) in the same request
    if (body.createTag && typeof body.createTag.name === 'string' && body.createTag.name.trim()) {
      const cleanName = body.createTag.name.trim()
      const existing = db
        .prepare(`SELECT id FROM collection_tags WHERE collection_id = ? AND lower(name) = lower(?)`)
        .get(collectionId, cleanName)
      if (existing) {
        tagIdsToAssign.add(existing.id)
      } else {
        const newTagId = crypto.randomUUID()
        db.prepare(
          `INSERT INTO collection_tags (id, collection_id, name, color, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(newTagId, collectionId, cleanName, body.createTag.color || '#e48ea6', now)
        tagIdsToAssign.add(newTagId)
      }
    }

    db.prepare(`DELETE FROM collection_video_tags WHERE collection_id = ? AND video_id = ?`).run(
      collectionId,
      videoId,
    )

    const verifyTag = db.prepare(`SELECT id FROM collection_tags WHERE id = ? AND collection_id = ?`)
    const linkStmt = db.prepare(
      `INSERT OR IGNORE INTO collection_video_tags (collection_id, video_id, collection_tag_id, assigned_at)
       VALUES (?, ?, ?, ?)`,
    )
    for (const tid of tagIdsToAssign) {
      if (verifyTag.get(tid, collectionId)) {
        linkStmt.run(collectionId, videoId, tid, now)
      }
    }

    sendJson(res, 200, {
      collectionTags: getVideoCollectionTags(collectionId, videoId),
      allCollectionTags: listCollectionTagsWithCounts(collectionId),
    })
    return
  }

  // Reorder videos in collection: PUT /api/collections/:id/reorder
  const colReorderMatch = pathname.match(/^\/api\/collections\/([^/]+)\/reorder$/)
  if (colReorderMatch && method === 'PUT') {
    const collectionId = decodeURIComponent(colReorderMatch[1])
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds : []
    const updatePos = db.prepare(
      `UPDATE collection_videos SET position = ? WHERE collection_id = ? AND video_id = ?`,
    )
    videoIds.forEach((vid, index) => {
      updatePos.run(index, collectionId, vid)
    })
    sendJson(res, 200, { reordered: true })
    return
  }

  // Batch remove videos from collection: POST /api/collections/:id/videos/batch-remove
  const colBatchRemoveMatch = pathname.match(/^\/api\/collections\/([^/]+)\/videos\/batch-remove$/)
  if (colBatchRemoveMatch && method === 'POST') {
    const collectionId = decodeURIComponent(colBatchRemoveMatch[1])
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds.filter(Boolean) : []
    const delLink = db.prepare(
      `DELETE FROM collection_videos WHERE collection_id = ? AND video_id = ?`,
    )
    const delTags = db.prepare(
      `DELETE FROM collection_video_tags WHERE collection_id = ? AND video_id = ?`,
    )
    for (const vid of videoIds) {
      delLink.run(collectionId, vid)
      delTags.run(collectionId, vid)
    }
    sendJson(res, 200, { removed: videoIds.length })
    return
  }

  // Batch add videos to collection: POST /api/collections/:id/videos/batch
  const colBatchMatch = pathname.match(/^\/api\/collections\/([^/]+)\/videos\/batch$/)
  if (colBatchMatch && method === 'POST') {
    const collectionId = decodeURIComponent(colBatchMatch[1])
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds.filter(Boolean) : []
    let pos =
      (db
        .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
        .get(collectionId)?.m ?? -1) + 1
    const now = new Date().toISOString()
    const ins = db.prepare(
      `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
       VALUES (?, ?, ?, ?)`,
    )
    for (const vid of videoIds) {
      ins.run(collectionId, vid, pos++, now)
    }
    sendJson(res, 200, { added: videoIds.length })
    return
  }

  // Move 1 or many videos to a target Collection (with optional physical file move into linked_folder_path)
  const colMoveMatch = pathname.match(/^\/api\/collections\/([^/]+)\/move-videos$/)
  if (colMoveMatch && method === 'POST') {
    const targetCollectionId = decodeURIComponent(colMoveMatch[1])
    const targetCol = db
      .prepare(`SELECT id, name, linked_folder_path FROM collections WHERE id = ?`)
      .get(targetCollectionId)
    if (!targetCol) {
      sendError(res, 404, 'Không tìm thấy bộ sưu tập đích')
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds.filter(Boolean) : []
    if (videoIds.length === 0) {
      sendError(res, 400, 'Chưa chọn video nào để chuyển')
      return
    }

    const fromCollectionId =
      typeof body.fromCollectionId === 'string' ? body.fromCollectionId.trim() : ''
    const removeFromSource = body.removeFromSource !== false && Boolean(fromCollectionId)
    const wantMoveFiles = Boolean(body.moveFiles)
    const destFolder =
      wantMoveFiles && targetCol.linked_folder_path && fs.existsSync(targetCol.linked_folder_path)
        ? targetCol.linked_folder_path
        : ''

    let pos =
      (db
        .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
        .get(targetCollectionId)?.m ?? -1) + 1
    const now = new Date().toISOString()

    const getVideoRow = db.prepare(`SELECT * FROM videos WHERE id = ?`)
    const updateVideoFile = db.prepare(
      `UPDATE videos SET storage_path = ?, filename = ?, volume_serial = ?, volume_rel_path = ?, updated_at = ? WHERE id = ?`,
    )
    const addLink = db.prepare(
      `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
       VALUES (?, ?, ?, ?)`,
    )
    const delLink = db.prepare(
      `DELETE FROM collection_videos WHERE collection_id = ? AND video_id = ?`,
    )
    const delColTags = db.prepare(
      `DELETE FROM collection_video_tags WHERE collection_id = ? AND video_id = ?`,
    )

    let movedCount = 0
    let filesMoved = 0
    let crossDriveCount = 0
    let sidecarsMoved = 0
    const errors = []

    for (const vid of videoIds) {
      const row = getVideoRow.get(vid)
      if (!row) continue

      if (destFolder && row.source_type === 'linked') {
        try {
          const mv = await moveVideoFileToFolder({
            videoRow: row,
            destFolderPath: destFolder,
            liveWatcher,
          })
          if (mv.moved) {
            const mvVol = volumeMonitor.getVolumeInfoForPath(mv.newPath)
            updateVideoFile.run(
              mv.newPath,
              mv.newFilename,
              mvVol.volumeSerial,
              mvVol.volumeRelPath,
              now,
              vid,
            )
            filesMoved += 1
            if (mv.crossDrive) crossDriveCount += 1
            sidecarsMoved += mv.sidecarsMoved || 0
          }
        } catch (err) {
          errors.push(`${row.title}: ${err.message}`)
          continue
        }
      }

      addLink.run(targetCollectionId, vid, pos++, now)
      if (removeFromSource && fromCollectionId !== targetCollectionId) {
        delLink.run(fromCollectionId, vid)
        delColTags.run(fromCollectionId, vid)
      }
      movedCount += 1
    }

    sendJson(res, 200, {
      movedCount,
      filesMoved,
      crossDriveCount,
      sidecarsMoved,
      destFolder,
      targetCollection: { id: targetCol.id, name: targetCol.name },
      errors,
    })
    return
  }

  // Upload / fetch custom cover image for a Collection: POST /api/collections/:id/cover
  const colCoverMatch = pathname.match(/^\/api\/collections\/([^/]+)\/cover$/)
  if (colCoverMatch && method === 'POST') {
    const collectionId = decodeURIComponent(colCoverMatch[1])
    const existing = db.prepare(`SELECT * FROM collections WHERE id = ?`).get(collectionId)
    if (!existing) {
      sendError(res, 404, 'Không tìm thấy bộ sưu tập')
      return
    }
    let body
    try {
      body = await readJsonBody(req, 12 * 1024 * 1024)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const now = new Date().toISOString()
    if (body.clear) {
      if (existing.cover_image_file) {
        await fsp.rm(path.join(THUMBS_DIR, existing.cover_image_file), { force: true }).catch(() => {})
      }
      db.prepare(
        `UPDATE collections SET cover_image_file = '', cover_video_id = '', updated_at = ? WHERE id = ?`,
      ).run(now, collectionId)
      sendJson(res, 200, { cleared: true, coverUrl: null })
      return
    }

    let saved = null
    try {
      if (body.imageUrl) {
        saved = await downloadRemoteImage(body.imageUrl, THUMBS_DIR, `col-${collectionId}`)
      } else if (body.imageDataUrl) {
        saved = await saveDataUrlImage(
          body.imageDataUrl,
          `col-${collectionId}-${Date.now().toString(36)}`,
        )
      }
    } catch (err) {
      sendError(res, 400, err.message || 'Không thể tải ảnh bìa bộ sưu tập')
      return
    }
    if (!saved) {
      sendError(res, 400, 'Dữ liệu ảnh bìa không hợp lệ')
      return
    }
    if (existing.cover_image_file && existing.cover_image_file !== saved) {
      await fsp.rm(path.join(THUMBS_DIR, existing.cover_image_file), { force: true }).catch(() => {})
    }
    db.prepare(
      `UPDATE collections SET cover_image_file = ?, cover_video_id = '', updated_at = ? WHERE id = ?`,
    ).run(saved, now, collectionId)
    sendJson(res, 200, {
      ok: true,
      coverImageFile: saved,
      coverUrl: `/media/thumb/${encodeURIComponent(saved)}`,
    })
    return
  }

  const collectionItemMatch = pathname.match(/^\/api\/collections\/([^/]+)$/)
  if (collectionItemMatch) {
    const collectionId = decodeURIComponent(collectionItemMatch[1])
    if (method === 'PATCH') {
      let body
      try {
        body = await readJsonBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }
      const existing = db.prepare(`SELECT * FROM collections WHERE id = ?`).get(collectionId)
      if (!existing) {
        sendError(res, 404, 'Không tìm thấy bộ sưu tập')
        return
      }
      const name = String(body.name || existing.name).trim() || existing.name
      const clash = db
        .prepare(`SELECT id FROM collections WHERE lower(trim(name)) = lower(?) AND id != ?`)
        .get(name, collectionId)
      if (clash) {
        sendError(res, 409, `Bộ sưu tập "${name}" đã tồn tại`)
        return
      }
      const description =
        typeof body.description === 'string' ? body.description : existing.description
      const color = body.color || existing.color
      const hasCoverVideoUpdate = typeof body.coverVideoId === 'string'
      const coverVideoId = hasCoverVideoUpdate
        ? body.coverVideoId.trim()
        : existing.cover_video_id || ''
      let coverImageFile = existing.cover_image_file || ''
      if (hasCoverVideoUpdate && coverImageFile) {
        await fsp.rm(path.join(THUMBS_DIR, coverImageFile), { force: true }).catch(() => {})
        coverImageFile = ''
      }
      let linkedFolderPath =
        typeof body.linkedFolderPath === 'string'
          ? body.linkedFolderPath.trim()
            ? path.resolve(body.linkedFolderPath.trim())
            : ''
          : existing.linked_folder_path || ''

      let folderSync = null
      if (body.renameFolder && name !== existing.name && linkedFolderPath) {
        try {
          folderSync = await renameCollectionFolderOnDisk({
            db,
            liveWatcher,
            collectionId,
            oldFolderPath: linkedFolderPath,
            newCollectionName: name,
          })
          if (folderSync?.newFolderPath) {
            linkedFolderPath = folderSync.newFolderPath
          }
        } catch (err) {
          sendError(res, 400, err.message || 'Không thể đổi tên thư mục gốc trên ổ đĩa')
          return
        }
      }

      const colVol = linkedFolderPath
        ? volumeMonitor.getVolumeInfoForPath(linkedFolderPath)
        : { volumeSerial: '', volumeRelPath: '' }
      const now = new Date().toISOString()
      db.prepare(
        `UPDATE collections SET name = ?, description = ?, color = ?, cover_video_id = ?, cover_image_file = ?, linked_folder_path = ?, linked_volume_serial = ?, linked_volume_rel_path = ?, updated_at = ? WHERE id = ?`,
      ).run(
        name,
        description,
        color,
        coverVideoId,
        coverImageFile,
        linkedFolderPath,
        colVol.volumeSerial,
        colVol.volumeRelPath,
        now,
        collectionId,
      )
      const updated = {
        id: collectionId,
        name,
        description,
        color,
        coverVideoId,
        coverImageFile,
        linkedFolderPath,
        createdAt: existing.created_at,
        updatedAt: now,
      }
      sendJson(res, 200, { ...updated, collection: updated, folderSync })
      return
    }
    if (method === 'DELETE') {
      const existingCol = db.prepare(`SELECT cover_image_file FROM collections WHERE id = ?`).get(collectionId)
      if (existingCol?.cover_image_file) {
        await fsp.rm(path.join(THUMBS_DIR, existingCol.cover_image_file), { force: true }).catch(() => {})
      }
      db.prepare(`UPDATE watch_folders SET default_collection_id = '' WHERE default_collection_id = ?`).run(
        collectionId,
      )
      db.prepare(`DELETE FROM collections WHERE id = ?`).run(collectionId)
      sendJson(res, 200, { deleted: true, id: collectionId })
      return
    }
  }

  const collectionVideosMatch = pathname.match(/^\/api\/collections\/([^/]+)\/videos(?:\/([^/]+))?$/)
  if (collectionVideosMatch) {
    const collectionId = decodeURIComponent(collectionVideosMatch[1])
    const videoIdParam = collectionVideosMatch[2] ? decodeURIComponent(collectionVideosMatch[2]) : ''

    if (method === 'POST' && !videoIdParam) {
      let body
      try {
        body = await readJsonBody(req)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }
      const videoId = String(body.videoId || '').trim()
      if (!videoId) {
        sendError(res, 400, 'Thiếu videoId')
        return
      }
      const maxPos =
        db
          .prepare(`SELECT COALESCE(MAX(position), -1) AS m FROM collection_videos WHERE collection_id = ?`)
          .get(collectionId)?.m ?? -1
      db.prepare(
        `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
         VALUES (?, ?, ?, ?)`,
      ).run(collectionId, videoId, maxPos + 1, new Date().toISOString())
      sendJson(res, 200, { added: true })
      return
    }

    if (method === 'DELETE' && videoIdParam) {
      db.prepare(`DELETE FROM collection_videos WHERE collection_id = ? AND video_id = ?`).run(
        collectionId,
        videoIdParam,
      )
      // Automatically clean up collection-scoped tags assigned to this removed video
      db.prepare(`DELETE FROM collection_video_tags WHERE collection_id = ? AND video_id = ?`).run(
        collectionId,
        videoIdParam,
      )
      sendJson(res, 200, { removed: true })
      return
    }
  }

  // Global Tags routes
  if (pathname === '/api/tags' && method === 'GET') {
    const tags = db
      .prepare(
        `SELECT t.id, t.name, t.color, COUNT(vt.video_id) AS videoCount
         FROM tags t
         LEFT JOIN video_tags vt ON vt.tag_id = t.id
         GROUP BY t.id
         ORDER BY videoCount DESC, lower(t.name) ASC`,
      )
      .all()
    sendJson(res, 200, { tags })
    return
  }

  if (pathname === '/api/tags' && method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendError(res, 400, err.message)
      return
    }
    const name = String(body.name || '').trim()
    if (!name) {
      sendError(res, 400, 'Tên thẻ không được để trống')
      return
    }
    const existing = db.prepare(`SELECT id, name, color FROM tags WHERE lower(name) = lower(?)`).get(name)
    if (existing) {
      sendJson(res, 200, { tag: existing })
      return
    }
    const id = crypto.randomUUID()
    const color = body.color || '#e48ea6'
    db.prepare(`INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)`).run(
      id,
      name,
      color,
      new Date().toISOString(),
    )
    sendJson(res, 201, { tag: { id, name, color, videoCount: 0 } })
    return
  }

  const tagItemMatch = pathname.match(/^\/api\/tags\/([^/]+)$/)
  if (tagItemMatch && method === 'DELETE') {
    const id = decodeURIComponent(tagItemMatch[1])
    db.prepare(`DELETE FROM tags WHERE id = ?`).run(id)
    sendJson(res, 200, { deleted: true, id })
    return
  }

  // Watch folders routes
  if (pathname === '/api/folders' && method === 'GET') {
    const folders = db.prepare(`SELECT * FROM watch_folders ORDER BY created_at DESC`).all()
    sendJson(res, 200, { folders })
    return
  }

  if (pathname === '/api/folders/scan' && method === 'POST') {
    await handleScanFolder(req, res)
    return
  }

  if (pathname === '/api/folders/rescan-all' && method === 'POST') {
    const savedFolders = db
      .prepare(`SELECT folder_path, default_collection_id FROM watch_folders`)
      .all()
    let scannedCount = 0
    let totalAdded = 0
    let totalSubtitles = 0
    for (const f of savedFolders) {
      if (!fs.existsSync(f.folder_path)) continue
      const summary = await scanSingleFolder(f.folder_path, {
        autoCreateCollection: false,
        targetCollectionId: f.default_collection_id || '',
        isRescan: true,
      })
      scannedCount += 1
      totalAdded += summary.added
      totalSubtitles += summary.subtitlesImported
    }
    const folders = db.prepare(`SELECT * FROM watch_folders ORDER BY created_at DESC`).all()
    sendJson(res, 200, { scannedCount, totalAdded, totalSubtitles, folders })
    return
  }

  const folderItemMatch = pathname.match(/^\/api\/folders\/([^/]+)$/)
  if (folderItemMatch && method === 'DELETE') {
    const id = decodeURIComponent(folderItemMatch[1])
    const existingFolder = db.prepare(`SELECT folder_path FROM watch_folders WHERE id = ?`).get(id)
    db.prepare(`DELETE FROM watch_folders WHERE id = ?`).run(id)
    if (existingFolder?.folder_path) {
      liveWatcher.unwatchFolder(existingFolder.folder_path)
    }
    sendJson(res, 200, { deleted: true, id, watcherCount: liveWatcher.getActiveCount() })
    return
  }

  // Production SPA fallback when dist/ exists
  if (fs.existsSync(DIST_DIR) && (method === 'GET' || method === 'HEAD')) {
    const requestedPath = pathname === '/' ? '/index.html' : pathname
    const candidate = path.resolve(DIST_DIR, '.' + requestedPath)
    if (candidate.startsWith(DIST_DIR + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase()
      res.writeHead(200, { 'Content-Type': STATIC_MIME[ext] || 'application/octet-stream' })
      if (method === 'HEAD') {
        res.end()
      } else {
        fs.createReadStream(candidate).pipe(res)
      }
      return
    }
    const indexHtml = path.join(DIST_DIR, 'index.html')
    if (!pathname.startsWith('/api/') && fs.existsSync(indexHtml)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      if (method === 'HEAD') {
        res.end()
      } else {
        fs.createReadStream(indexHtml).pipe(res)
      }
      return
    }
  }

  sendError(res, 404, 'Không tìm thấy endpoint')
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('[Chronotheca Server Error]', err)
    if (!res.headersSent) {
      sendError(res, 500, 'Lỗi máy chủ nội bộ')
    } else {
      res.end()
    }
  })
})

server.listen(PORT, HOST, async () => {
  await volumeMonitor.init().catch(() => {})
  initSavedFolderWatchers()
  const lanIps = getLanIpv4Addresses()
  const lanHint = lanIps[0] ? ` | LAN: http://${lanIps[0].address}:${PORT}` : ''
  console.log(
    `Chronotheca media server running at http://${HOST}:${PORT}${lanHint} (watching ${liveWatcher.getActiveCount()} folders)`,
  )
})
