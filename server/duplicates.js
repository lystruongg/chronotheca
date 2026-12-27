import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { db, hydrateVideo } from './db.js'
import { computeFastFileHash, walkVideoFolder } from './media.js'

const NOISE_TOKENS = new Set([
  'mp4',
  'webm',
  'mov',
  'mkv',
  'm4v',
  'avi',
  '1080p',
  '720p',
  '480p',
  '360p',
  '2160p',
  '4k',
  'uhd',
  'fhd',
  'hd',
  'sd',
  '60fps',
  '30fps',
  'vietsub',
  'engsub',
  'full',
  'official',
  'youtube',
  'bilibili',
  'copy',
  'subnhanh',
])

export function normalizeTitleForCompare(title) {
  const ascii = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')

  const tokens = ascii
    .split(/\s+/)
    .filter((t) => t.length > 0 && !NOISE_TOKENS.has(t))

  return tokens.join(' ').trim()
}

function titleSimilarity(normA, normB) {
  if (!normA || !normB) return 0
  if (normA === normB) return 1
  const setA = new Set(normA.split(' '))
  const setB = new Set(normB.split(' '))
  if (setA.size === 0 || setB.size === 0) return 0
  let common = 0
  for (const w of setA) {
    if (setB.has(w)) common += 1
  }
  const union = new Set([...setA, ...setB]).size
  return common / union
}

/**
 * Scores a video inside a duplicate group so Chronotheca recommends keeping the best version.
 */
function scoreVideoQuality(v) {
  let score = 0
  // Resolution dominates quality (4K > 1080p > 720p > SD)
  score += Math.min(4000, Number(v.height) || 0) * 10
  // Prefer linked original files over managed copies in data/
  if (v.sourceType === 'linked' && !v.fileMissing) score += 2500
  if (v.fileMissing) score -= 50000
  // Metadata richness
  score += (v.bookmarkCount || 0) * 400
  score += (v.subtitleCount || 0) * 350
  score += (v.collections?.length || 0) * 250
  score += (v.tags?.length || 0) * 100
  if (v.isFavorite) score += 600
  if (v.rating) score += v.rating * 120
  // Slightly prefer higher bitrate / larger file size when resolution ties
  score += Math.min(800, Math.round((Number(v.fileSize) || 0) / (5 * 1024 * 1024)))
  return score
}

/**
 * Runs a 3-tier duplicate analysis across the entire library + optional watched folders on disk:
 *   1. 'exact-hash'    — 100% identical content fingerprint (including unindexed duplicates in watched folders)
 *   2. 'same-content'  — Matching normalized title + nearly identical duration (e.g., 720p vs 1080p or edited metadata)
 *   3. 'same-size'     — Identical file size + duration with completely different filenames
 */
export async function scanLibraryDuplicates({ includeDiskFolders = true } = {}) {
  const rows = db.prepare(`SELECT * FROM videos ORDER BY created_at ASC`).all()
  const videos = rows.map((r) => hydrateVideo(r))

  // Ensure every existing video on disk has an up-to-date file_hash
  const updateHashStmt = db.prepare(`UPDATE videos SET file_hash = ? WHERE id = ?`)
  for (const v of videos) {
    if (!v.fileHash && !v.fileMissing && v.storagePath && fs.existsSync(v.storagePath)) {
      try {
        v.fileHash = await computeFastFileHash(v.storagePath)
        updateHashStmt.run(v.fileHash, v.id)
      } catch {
        // Skip unreadable file
      }
    }
  }

  const groups = []
  const assignedPairKeys = new Set()

  const markPaired = (items) => {
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i].id || items[i].storagePath
        const b = items[j].id || items[j].storagePath
        assignedPairKeys.add(a < b ? `${a}|${b}` : `${b}|${a}`)
      }
    }
  }

  const isAlreadyPaired = (a, b) => {
    const ka = a.id || a.storagePath
    const kb = b.id || b.storagePath
    return assignedPairKeys.has(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`)
  }

  // Tier 1A: Exact hash duplicates inside the library
  const byHash = new Map()
  for (const v of videos) {
    if (!v.fileHash) continue
    if (!byHash.has(v.fileHash)) byHash.set(v.fileHash, [])
    byHash.get(v.fileHash).push(v)
  }

  // Tier 1B: Unindexed duplicate files sitting inside watched folders on disk
  const indexedPathsLower = new Set(
    videos.filter((v) => v.storagePath).map((v) => path.resolve(v.storagePath).toLowerCase()),
  )
  const diskExtrasByHash = new Map()

  if (includeDiskFolders) {
    const folders = db.prepare(`SELECT folder_path FROM watch_folders`).all()
    for (const folder of folders) {
      if (!folder.folder_path || !fs.existsSync(folder.folder_path)) continue
      const diskFiles = await walkVideoFolder(folder.folder_path)
      for (const fullPath of diskFiles) {
        const resolved = path.resolve(fullPath)
        if (indexedPathsLower.has(resolved.toLowerCase())) continue
        try {
          const st = await fsp.stat(resolved)
          if (!st.isFile() || st.size === 0) continue
          const hash = await computeFastFileHash(resolved)
          if (byHash.has(hash) || diskExtrasByHash.has(hash)) {
            if (!diskExtrasByHash.has(hash)) diskExtrasByHash.set(hash, [])
            diskExtrasByHash.get(hash).push({
              id: null,
              isUnindexedDiskFile: true,
              title: path.basename(resolved, path.extname(resolved)),
              filename: path.basename(resolved),
              storagePath: resolved,
              sourceType: 'disk-only',
              fileSize: st.size,
              duration: 0,
              width: 0,
              height: 0,
              thumbnailUrl: null,
              fileHash: hash,
              fileMissing: false,
            })
          }
        } catch {
          // Ignore unreadable disk file
        }
      }
    }
  }

  // Build Tier 1 Exact Hash groups
  const allHashes = new Set([...byHash.keys(), ...diskExtrasByHash.keys()])
  for (const hash of allHashes) {
    const libItems = byHash.get(hash) || []
    const diskItems = diskExtrasByHash.get(hash) || []
    const combined = [...libItems, ...diskItems]
    if (combined.length < 2) continue

    const ranked = [...combined].sort((a, b) => {
      if (a.isUnindexedDiskFile !== b.isUnindexedDiskFile) {
        return a.isUnindexedDiskFile ? 1 : -1
      }
      return scoreVideoQuality(b) - scoreVideoQuality(a)
    })

    const keepItem = ranked[0]
    const reclaimableBytes = ranked
      .slice(1)
      .reduce((sum, item) => sum + (Number(item.fileSize) || 0), 0)

    groups.push({
      id: `exact-${hash.slice(0, 12)}`,
      matchType: 'exact',
      matchLabel: 'Trùng 100% nội dung',
      reason: diskItems.length > 0
        ? 'Cùng mã vân tay tệp (bao gồm bản trùng nằm trên ổ đĩa)'
        : 'Cùng mã vân tay tệp (nội dung giống hệt nhau)',
      recommendedKeepKey: keepItem.id || keepItem.storagePath,
      reclaimableBytes,
      items: ranked.map((item) => ({
        ...item,
        itemKey: item.id || item.storagePath,
        isRecommended: (item.id || item.storagePath) === (keepItem.id || keepItem.storagePath),
      })),
    })
    markPaired(ranked)
  }

  // Tier 1C: Same iPhone Photos Asset Name (catches re-sent / re-encoded / USB+Shortcut copies of the same iPhone clip)
  const byPhoneAsset = new Map()
  for (const v of videos) {
    const assetKey = String(v.phoneAssetName || '').trim().toLowerCase()
    if (!assetKey) continue
    if (!byPhoneAsset.has(assetKey)) byPhoneAsset.set(assetKey, [])
    byPhoneAsset.get(assetKey).push(v)
  }

  for (const [assetKey, list] of byPhoneAsset.entries()) {
    if (list.length < 2) continue
    const ungrouped = []
    for (const item of list) {
      if (ungrouped.length === 0 || ungrouped.some((prev) => !isAlreadyPaired(prev, item))) {
        ungrouped.push(item)
      }
    }
    if (ungrouped.length < 2) continue

    const ranked = [...ungrouped].sort((a, b) => scoreVideoQuality(b) - scoreVideoQuality(a))
    const keepItem = ranked[0]
    const reclaimableBytes = ranked
      .slice(1)
      .reduce((sum, item) => sum + (Number(item.fileSize) || 0), 0)

    groups.push({
      id: `iphone-${keepItem.id.slice(0, 12)}`,
      matchType: 'exact',
      matchLabel: 'Cùng clip gốc từ iPhone Photos',
      reason: `Cùng mã ảnh gốc iPhone "${keepItem.phoneAssetName || assetKey}" (có thể gửi lại từ Photos hoặc khác nén)`,
      recommendedKeepKey: keepItem.id,
      reclaimableBytes,
      items: ranked.map((item) => ({
        ...item,
        itemKey: item.id,
        isRecommended: item.id === keepItem.id,
      })),
    })
    markPaired(ranked)
  }

  // Tier 2: Similar Title + Matching Duration (e.g., 720p vs 1080p, or metadata-edited copy)
  const normCache = new Map(videos.map((v) => [v.id, normalizeTitleForCompare(v.title)]))
  const visitedSimilar = new Set()

  for (let i = 0; i < videos.length; i += 1) {
    const a = videos[i]
    if (visitedSimilar.has(a.id)) continue
    const normA = normCache.get(a.id)
    if (!normA || normA.length < 3) continue

    const cluster = [a]
    for (let j = i + 1; j < videos.length; j += 1) {
      const b = videos[j]
      if (visitedSimilar.has(b.id) || isAlreadyPaired(a, b)) continue
      const normB = normCache.get(b.id)
      const sim = titleSimilarity(normA, normB)
      if (sim < 0.82) continue

      const durA = Number(a.duration) || 0
      const durB = Number(b.duration) || 0
      const durationMatches =
        (durA > 0 && durB > 0 && Math.abs(durA - durB) <= 3.5) ||
        (durA === 0 && durB === 0 && sim === 1)

      if (durationMatches) {
        cluster.push(b)
      }
    }

    if (cluster.length >= 2) {
      for (const item of cluster) visitedSimilar.add(item.id)
      const ranked = [...cluster].sort((x, y) => scoreVideoQuality(y) - scoreVideoQuality(x))
      const keepItem = ranked[0]
      const reclaimableBytes = ranked
        .slice(1)
        .reduce((sum, item) => sum + (Number(item.fileSize) || 0), 0)

      groups.push({
        id: `similar-${keepItem.id.slice(0, 12)}`,
        matchType: 'similar',
        matchLabel: 'Cùng nội dung / Khác chất lượng',
        reason: 'Tên tương đồng cao và cùng thời lượng (có thể khác độ phân giải hoặc đã sửa chi tiết)',
        recommendedKeepKey: keepItem.id,
        reclaimableBytes,
        items: ranked.map((item) => ({
          ...item,
          itemKey: item.id,
          isRecommended: item.id === keepItem.id,
        })),
      })
      markPaired(ranked)
    }
  }

  // Tier 3: Exact Same File Size + Same Duration with Different Filenames
  const bySize = new Map()
  for (const v of videos) {
    if (!v.fileSize || v.fileSize < 1024) continue
    const bucket = String(v.fileSize)
    if (!bySize.has(bucket)) bySize.set(bucket, [])
    bySize.get(bucket).push(v)
  }

  for (const [sizeKey, list] of bySize.entries()) {
    if (list.length < 2) continue
    // Filter out pairs already reported in Tier 1 or Tier 2
    const fresh = []
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (isAlreadyPaired(list[i], list[j])) continue
        const durA = Number(list[i].duration) || 0
        const durB = Number(list[j].duration) || 0
        if (durA > 0 && durB > 0 && Math.abs(durA - durB) > 1.5) continue
        if (!fresh.includes(list[i])) fresh.push(list[i])
        if (!fresh.includes(list[j])) fresh.push(list[j])
      }
    }
    if (fresh.length < 2) continue

    const ranked = [...fresh].sort((x, y) => scoreVideoQuality(y) - scoreVideoQuality(x))
    const keepItem = ranked[0]
    const reclaimableBytes = ranked
      .slice(1)
      .reduce((sum, item) => sum + (Number(item.fileSize) || 0), 0)

    groups.push({
      id: `size-${sizeKey}`,
      matchType: 'size',
      matchLabel: 'Trùng dung lượng & thời lượng',
      reason: 'Khác tên tệp nhưng giống hệt kích thước byte và thời lượng',
      recommendedKeepKey: keepItem.id,
      reclaimableBytes,
      items: ranked.map((item) => ({
        ...item,
        itemKey: item.id,
        isRecommended: item.id === keepItem.id,
      })),
    })
    markPaired(ranked)
  }

  const totalReclaimableBytes = groups.reduce((s, g) => s + g.reclaimableBytes, 0)
  const totalDuplicateItems = groups.reduce((s, g) => s + Math.max(0, g.items.length - 1), 0)

  return {
    scannedVideos: videos.length,
    groupCount: groups.length,
    totalDuplicateItems,
    totalReclaimableBytes,
    groups,
  }
}

/**
 * Merges collections, global tags, collection-scoped tags, bookmarks, subtitles,
 * favorite/watchLater flags, and highest rating from duplicateVideoId into keepVideoId
 * so deduplication never loses any user curation!
 */
export function mergeVideoMetadataBeforeDelete(keepVideoId, duplicateVideoId) {
  if (!keepVideoId || !duplicateVideoId || keepVideoId === duplicateVideoId) return

  const keep = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(keepVideoId)
  const dup = db.prepare(`SELECT * FROM videos WHERE id = ?`).get(duplicateVideoId)
  if (!keep || !dup) return

  // Merge collections
  db.prepare(
    `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
     SELECT collection_id, ?, position, added_at FROM collection_videos WHERE video_id = ?`,
  ).run(keepVideoId, duplicateVideoId)

  // Merge collection-scoped tags
  db.prepare(
    `INSERT OR IGNORE INTO collection_video_tags (collection_id, video_id, collection_tag_id, assigned_at)
     SELECT collection_id, ?, collection_tag_id, assigned_at FROM collection_video_tags WHERE video_id = ?`,
  ).run(keepVideoId, duplicateVideoId)

  // Merge global tags
  db.prepare(
    `INSERT OR IGNORE INTO video_tags (video_id, tag_id)
     SELECT ?, tag_id FROM video_tags WHERE video_id = ?`,
  ).run(keepVideoId, duplicateVideoId)

  // Move bookmarks (avoiding duplicate timestamps within 0.5s with same label)
  const existingBms = db
    .prepare(`SELECT time_sec, label FROM bookmarks WHERE video_id = ?`)
    .all(keepVideoId)
  const dupBms = db.prepare(`SELECT * FROM bookmarks WHERE video_id = ?`).all(duplicateVideoId)
  const moveBm = db.prepare(`UPDATE bookmarks SET video_id = ? WHERE id = ?`)
  for (const bm of dupBms) {
    const clash = existingBms.some(
      (e) => Math.abs(e.time_sec - bm.time_sec) < 0.5 && e.label === bm.label,
    )
    if (!clash) {
      moveBm.run(keepVideoId, bm.id)
    }
  }

  // Move subtitles
  db.prepare(`UPDATE subtitles SET video_id = ? WHERE video_id = ?`).run(keepVideoId, duplicateVideoId)

  // Preserve favorite, watch_later, highest rating, description/author if empty on kept video
  db.prepare(
    `UPDATE videos
     SET is_favorite = MAX(is_favorite, ?),
         watch_later = MAX(watch_later, ?),
         rating = MAX(rating, ?),
         watch_count = watch_count + ?,
         author = CASE WHEN trim(author) = '' THEN ? ELSE author END,
         description = CASE WHEN trim(description) = '' THEN ? ELSE description END,
         series_name = CASE WHEN trim(series_name) = '' THEN ? ELSE series_name END
     WHERE id = ?`,
  ).run(
    dup.is_favorite || 0,
    dup.watch_later || 0,
    dup.rating || 0,
    dup.watch_count || 0,
    dup.author || '',
    dup.description || '',
    dup.series_name || '',
    keepVideoId,
  )
}
