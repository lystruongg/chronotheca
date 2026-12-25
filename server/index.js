import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  SUBTITLES_DIR,
  THUMBS_DIR,
  VIDEOS_DIR,
  db,
  getCategoryById,
  getVideoCollectionTags,
  hydrateVideo,
  hydrateVideoDetail,
  listAllCategories,
} from './db.js'
import { inferCategoryFromPath, inferSeriesFromFilename } from './categories.js'
import { syncMetadataToOriginalFile } from './fileSync.js'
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
import { srtToVtt } from './srtToVtt.js'

const PORT = Number(process.env.PORT || 3456)
const HOST = process.env.HOST || '127.0.0.1'
const DIST_DIR = path.resolve(process.cwd(), 'dist')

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

function getLibraryStats() {
  const agg = db
    .prepare(
      `SELECT
        COUNT(*) AS totalVideos,
        COALESCE(SUM(file_size), 0) AS totalBytes,
        COALESCE(SUM(duration), 0) AS totalDuration,
        SUM(CASE WHEN is_favorite = 1 THEN 1 ELSE 0 END) AS favoriteCount,
        SUM(CASE WHEN watch_later = 1 THEN 1 ELSE 0 END) AS watchLaterCount,
        SUM(CASE WHEN watch_position > 1 AND completed = 0 THEN 1 ELSE 0 END) AS continueCount
       FROM videos`,
    )
    .get()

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

  const videoId = crypto.randomUUID()
  const storedFilePath = path.join(VIDEOS_DIR, `${videoId}${ext}`)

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
    sendJson(res, 200, {
      duplicate: true,
      message: 'Video này đã tồn tại trong thư viện',
      video: hydrateVideoDetail(existing),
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

  const title = (titleHeader && titleHeader.trim()) || titleFromFilename(filename)
  const requestedCategory = req.headers['x-video-category']
    ? decodeURIComponent(String(req.headers['x-video-category']))
    : ''
  const inferredCat = requestedCategory || inferCategoryFromPath(filename)
  const categoryId = getCategoryById(inferredCat).id
  const seriesName = inferSeriesFromFilename(filename, categoryId)

  db.prepare(
    `INSERT INTO videos (
      id, title, author, description, category_id, series_name, filename, storage_path, source_type, mime_type,
      file_size, file_hash, duration, width, height, codec,
      recorded_at, created_at, updated_at, thumbnail_file
    ) VALUES (?, ?, '', '', ?, ?, ?, ?, 'uploaded', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    videoId,
    title,
    categoryId,
    seriesName,
    filename,
    storedFilePath,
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
  )

  const created = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(videoId)
  sendJson(res, 201, {
    duplicate: false,
    video: hydrateVideoDetail(created),
  })
}

function revealFileInOs(filePath) {
  const resolved = path.resolve(filePath)
  if (process.platform === 'win32') {
    const child = spawn('explorer.exe', [`/select,${resolved}`], {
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

async function scanSingleFolder(resolvedDir, { autoCreateCollection = true } = {}) {
  const files = await walkVideoFolder(resolvedDir)
  const now = new Date().toISOString()

  let targetCollection = null
  if (autoCreateCollection && files.length > 0) {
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
      recorded_at, created_at, updated_at, thumbnail_file
    ) VALUES (?, ?, '', '', ?, ?, ?, ?, 'linked', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      if (targetCollection) {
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
      if (targetCollection) {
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

  if (existingFolder) {
    db.prepare(
      `UPDATE watch_folders SET last_scanned_at = ?, video_count = ? WHERE id = ?`,
    ).run(now, files.length, existingFolder.id)
  } else {
    db.prepare(
      `INSERT INTO watch_folders (id, folder_path, last_scanned_at, video_count, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(crypto.randomUUID(), resolvedDir, now, files.length, now)
  }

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
  const sort = url.searchParams.get('sort') || (collectionId ? 'collection_order' : 'recorded_desc')

  const baseConditions = []
  const baseParams = []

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
      case 'recorded_asc':
        orderBy = 'v.recorded_at ASC'
        break
      case 'title_asc':
        orderBy = 'lower(v.title) ASC'
        break
      case 'duration_desc':
        orderBy = 'v.duration DESC'
        break
      case 'size_desc':
        orderBy = 'v.file_size DESC'
        break
      case 'rating_desc':
        orderBy = 'v.rating DESC, v.recorded_at DESC'
        break
      default:
        orderBy = 'v.recorded_at DESC, v.created_at DESC'
    }
  }

  const rows = db.prepare(`SELECT v.* FROM videos v ${whereClause} ORDER BY ${orderBy}`).all(...params)
  const videos = rows.map((row) => hydrateVideo(row, { collectionId }))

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

  // API routes
  if (pathname === '/api/health' && method === 'GET') {
    const tools = await detectMediaTools()
    sendJson(res, 200, {
      status: 'ok',
      app: 'Chronotheca',
      tools,
      stats: getLibraryStats(),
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

  if (pathname === '/api/videos' && method === 'GET') {
    await handleListVideos(url, res)
    return
  }

  if (pathname === '/api/videos/upload' && method === 'POST') {
    await handleUploadVideo(req, res, url)
    return
  }

  if (pathname === '/api/videos/cleanup-missing' && method === 'POST') {
    const allRows = db.prepare(`SELECT id, storage_path FROM videos`).all()
    let removed = 0
    for (const row of allRows) {
      if (!row.storage_path || !fs.existsSync(row.storage_path)) {
        db.prepare(`DELETE FROM videos WHERE id = ?`).run(row.id)
        removed += 1
      }
    }
    sendJson(res, 200, { removed })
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
    const hasCategory = typeof body.categoryId === 'string' && body.categoryId.trim() !== ''
    const validCatId = hasCategory ? getCategoryById(body.categoryId.trim()).id : null
    const hasSeries = typeof body.seriesName === 'string'
    const cleanSeries = hasSeries ? body.seriesName.trim() : null

    for (const vid of videoIds) {
      if (hasCategory && hasSeries) {
        db.prepare(
          `UPDATE videos SET category_id = ?, series_name = ?, updated_at = ? WHERE id = ?`,
        ).run(validCatId, cleanSeries, now, vid)
      } else if (hasCategory) {
        db.prepare(`UPDATE videos SET category_id = ?, updated_at = ? WHERE id = ?`).run(
          validCatId,
          now,
          vid,
        )
      } else if (hasSeries) {
        db.prepare(`UPDATE videos SET series_name = ?, updated_at = ? WHERE id = ?`).run(
          cleanSeries,
          now,
          vid,
        )
      }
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

        if (fileSync.storagePath) storagePath = fileSync.storagePath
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
      sendJson(res, 200, {
        video: hydrateVideoDetail(updated, { collectionId: collectionContext }),
        fileSync,
      })
      return
    }

    if (!subRoute && method === 'DELETE') {
      const subs = db.prepare(`SELECT file_name FROM subtitles WHERE video_id = ?`).all(videoId)
      let frames
      try {
        frames = JSON.parse(existing.preview_frames_json || '[]')
      } catch {
        frames = []
      }

      db.prepare(`DELETE FROM videos WHERE id = ?`).run(videoId)

      if (existing.source_type === 'uploaded' && existing.storage_path) {
        await fsp.rm(existing.storage_path, { force: true }).catch(() => {})
      }
      if (existing.thumbnail_file) {
        await fsp.rm(path.join(THUMBS_DIR, existing.thumbnail_file), { force: true }).catch(() => {})
      }
      for (const frame of frames) {
        await fsp.rm(path.join(THUMBS_DIR, frame), { force: true }).catch(() => {})
      }
      for (const sub of subs) {
        await fsp.rm(path.join(SUBTITLES_DIR, sub.file_name), { force: true }).catch(() => {})
      }

      sendJson(res, 200, { deleted: true, id: videoId })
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
        body = await readJsonBody(req, 6 * 1024 * 1024)
      } catch (err) {
        sendError(res, 400, err.message)
        return
      }
      const saved = await saveDataUrlImage(body.imageDataUrl, `${videoId}-thumb`)
      if (!saved) {
        sendError(res, 400, 'Dữ liệu ảnh bìa không hợp lệ')
        return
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

  // Collections routes
  if (pathname === '/api/collections' && method === 'GET') {
    const collections = db
      .prepare(
        `SELECT c.id, c.name, c.description, c.color, c.created_at AS createdAt, c.updated_at AS updatedAt,
                COUNT(DISTINCT cv.video_id) AS videoCount,
                (SELECT COUNT(*) FROM collection_tags ct WHERE ct.collection_id = c.id) AS tagCount
         FROM collections c
         LEFT JOIN collection_videos cv ON cv.collection_id = c.id
         GROUP BY c.id
         ORDER BY c.created_at DESC`,
      )
      .all()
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
    db.prepare(
      `INSERT INTO collections (id, name, description, color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, name, String(body.description || '').trim(), body.color || '#e48ea6', now, now)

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
      db.prepare(
        `UPDATE collections SET name = ?, description = ?, color = ?, updated_at = ? WHERE id = ?`,
      ).run(name, description, color, new Date().toISOString(), collectionId)
      sendJson(res, 200, { id: collectionId, name, description, color })
      return
    }
    if (method === 'DELETE') {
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
    const savedFolders = db.prepare(`SELECT folder_path FROM watch_folders`).all()
    let scannedCount = 0
    let totalAdded = 0
    let totalSubtitles = 0
    for (const f of savedFolders) {
      if (!fs.existsSync(f.folder_path)) continue
      const summary = await scanSingleFolder(f.folder_path, { autoCreateCollection: true })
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
    db.prepare(`DELETE FROM watch_folders WHERE id = ?`).run(id)
    sendJson(res, 200, { deleted: true, id })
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

server.listen(PORT, HOST, () => {
  console.log(`Chronotheca media server running at http://${HOST}:${PORT}`)
})
