import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DATA_DIR } from './db.js'

const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
])

const SIDECAR_EXTENSIONS = ['.nfo', '.srt', '.vtt']

function normalizeCompare(p) {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function sanitizeFolderName(rawName) {
  let clean = String(rawName || '')
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()

  if (!clean) return ''
  if (WINDOWS_RESERVED_NAMES.has(clean.toLowerCase())) {
    clean = `${clean}_folder`
  }
  return clean
}

/**
 * Safety guard: prevents renaming or moving OS root drives, Windows system dirs,
 * user profile standard folders (Downloads, Desktop, Videos, Documents...), or Chronotheca data/.
 */
export function isProtectedSystemFolder(folderPath) {
  if (!folderPath) return { protected: true, reason: 'Chưa liên kết thư mục' }
  const resolved = path.resolve(folderPath)
  const parsed = path.parse(resolved)

  // Drive root like C:\, D:\, G:\ or /
  if (normalizeCompare(resolved) === normalizeCompare(parsed.root)) {
    return { protected: true, reason: 'Không thể đổi tên thư mục gốc của ổ đĩa' }
  }

  const home = os.homedir()
  const protectedDirs = [
    home,
    path.join(home, 'Desktop'),
    path.join(home, 'Downloads'),
    path.join(home, 'Documents'),
    path.join(home, 'Videos'),
    path.join(home, 'Music'),
    path.join(home, 'Pictures'),
    path.join(home, 'OneDrive'),
    path.join(home, 'AppData'),
    DATA_DIR,
    path.resolve(process.cwd()),
  ]

  if (process.platform === 'win32') {
    const sysDrive = process.env.SystemDrive || 'C:'
    protectedDirs.push(
      path.join(sysDrive, 'Windows'),
      path.join(sysDrive, 'Program Files'),
      path.join(sysDrive, 'Program Files (x86)'),
      path.join(sysDrive, 'ProgramData'),
      path.join(sysDrive, 'Users'),
    )
  }

  const targetNorm = normalizeCompare(resolved)
  for (const pDir of protectedDirs) {
    if (!pDir) continue
    if (targetNorm === normalizeCompare(pDir)) {
      return {
        protected: true,
        reason: `Thư mục hệ thống "${path.basename(resolved) || resolved}" được bảo vệ khỏi đổi tên tự động`,
      }
    }
  }

  // Also protect anything inside Chronotheca's internal data/ folder
  const dataNorm = normalizeCompare(DATA_DIR)
  if (targetNorm === dataNorm || targetNorm.startsWith(dataNorm + path.sep)) {
    return { protected: true, reason: 'Không thể đổi tên thư mục dữ liệu nội bộ của Chronotheca' }
  }

  return { protected: false, reason: '' }
}

/**
 * Checks if `childPath` resides inside `parentDir` (case-insensitive on Windows).
 */
export function isPathInsideDir(childPath, parentDir) {
  if (!childPath || !parentDir) return false
  const childNorm = normalizeCompare(childPath)
  const parentNorm = normalizeCompare(parentDir)
  return childNorm === parentNorm || childNorm.startsWith(parentNorm + path.sep)
}

/**
 * Replaces the leading `oldPrefix` of `fullPath` with `newPrefix`, preserving original relative subpaths.
 */
function replacePathPrefix(fullPath, oldPrefix, newPrefix) {
  const rel = path.relative(path.resolve(oldPrefix), path.resolve(fullPath))
  return rel ? path.join(path.resolve(newPrefix), rel) : path.resolve(newPrefix)
}

/**
 * Safely renames a Collection's linked physical folder on disk and atomically updates
 * all affected videos, watch_folders, and collections in SQLite while suppressing LiveWatcher noise.
 */
export async function renameCollectionFolderOnDisk({
  db,
  liveWatcher,
  collectionId,
  oldFolderPath,
  newCollectionName,
}) {
  const resolvedOld = path.resolve(oldFolderPath)
  const guard = isProtectedSystemFolder(resolvedOld)
  if (guard.protected) {
    throw new Error(guard.reason)
  }
  if (!fs.existsSync(resolvedOld)) {
    throw new Error(`Không tìm thấy thư mục gốc trên ổ đĩa: ${resolvedOld}`)
  }

  const safeNewLeaf = sanitizeFolderName(newCollectionName)
  if (!safeNewLeaf) {
    throw new Error('Tên bộ sưu tập không hợp lệ để đặt tên thư mục')
  }

  const parentDir = path.dirname(resolvedOld)
  const resolvedNew = path.join(parentDir, safeNewLeaf)

  // Nothing to rename if identical (exact case)
  if (resolvedOld === resolvedNew) {
    return {
      renamed: false,
      oldFolderPath: resolvedOld,
      newFolderPath: resolvedNew,
      updatedVideosCount: 0,
    }
  }

  const isCaseOnlyRename =
    process.platform === 'win32' && resolvedOld.toLowerCase() === resolvedNew.toLowerCase()

  if (!isCaseOnlyRename && fs.existsSync(resolvedNew)) {
    throw new Error(`Thư mục đích "${resolvedNew}" đã tồn tại trên ổ đĩa`)
  }

  // Gather affected videos BEFORE renaming so we can suppress watcher events cleanly
  const allLinkedVideos = db
    .prepare(`SELECT id, storage_path FROM videos WHERE source_type = 'linked'`)
    .all()
  const affectedVideos = allLinkedVideos.filter((v) => isPathInsideDir(v.storage_path, resolvedOld))

  const savedWatchFolders = db.prepare(`SELECT id, folder_path, default_collection_id FROM watch_folders`).all()
  const affectedWatchFolders = savedWatchFolders.filter((f) =>
    isPathInsideDir(f.folder_path, resolvedOld),
  )

  // Temporarily unwatch old folder (and parent rename-only watcher if any)
  for (const wf of affectedWatchFolders) {
    liveWatcher?.unwatchFolder(wf.folder_path)
  }
  liveWatcher?.unwatchFolder(resolvedOld)
  for (const v of affectedVideos) {
    liveWatcher?.suppressTemporarily(v.storage_path, 6000)
    const nextPath = replacePathPrefix(v.storage_path, resolvedOld, resolvedNew)
    liveWatcher?.suppressTemporarily(nextPath, 6000)
  }

  // Perform the physical folder rename on disk
  try {
    if (isCaseOnlyRename) {
      const tempPath = path.join(parentDir, `${safeNewLeaf}.chronotheca-case-${Date.now()}`)
      await fsp.rename(resolvedOld, tempPath)
      await fsp.rename(tempPath, resolvedNew)
    } else {
      await fsp.rename(resolvedOld, resolvedNew)
    }
  } catch (err) {
    // Re-attach watchers if rename failed (e.g. file locked by Explorer or player)
    for (const wf of affectedWatchFolders) {
      if (fs.existsSync(wf.folder_path)) {
        liveWatcher?.watchFolder(wf.folder_path, {
          collectionId: wf.default_collection_id || '',
          mode: 'full',
        })
      }
    }
    const hint =
      err.code === 'EPERM' || err.code === 'EBUSY'
        ? ' (có video hoặc cửa sổ Explorer đang mở trong thư mục này — hãy đóng video rồi thử lại)'
        : ''
    throw new Error(`Không thể đổi tên thư mục trên ổ đĩa: ${err.message}${hint}`, { cause: err })
  }

  // Atomically update SQLite paths for all affected videos, watch_folders, and collections
  const now = new Date().toISOString()
  const updateVideoPath = db.prepare(
    `UPDATE videos SET storage_path = ?, updated_at = ? WHERE id = ?`,
  )
  const updateWatchPath = db.prepare(`UPDATE watch_folders SET folder_path = ? WHERE id = ?`)
  const updateColFolder = db.prepare(
    `UPDATE collections SET linked_folder_path = ?, updated_at = ? WHERE id = ?`,
  )

  db.exec('BEGIN')
  try {
    for (const v of affectedVideos) {
      const nextPath = replacePathPrefix(v.storage_path, resolvedOld, resolvedNew)
      updateVideoPath.run(nextPath, now, v.id)
    }

    for (const wf of affectedWatchFolders) {
      const nextWfPath = replacePathPrefix(wf.folder_path, resolvedOld, resolvedNew)
      updateWatchPath.run(nextWfPath, wf.id)
    }

    // Update this collection and any other collection whose linked_folder_path was inside resolvedOld
    const allCols = db
      .prepare(`SELECT id, linked_folder_path FROM collections WHERE linked_folder_path != ''`)
      .all()
    for (const c of allCols) {
      if (c.id === collectionId || isPathInsideDir(c.linked_folder_path, resolvedOld)) {
        const nextColPath = replacePathPrefix(c.linked_folder_path, resolvedOld, resolvedNew)
        updateColFolder.run(nextColPath, now, c.id)
      }
    }

    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  // Re-attach watchers at the new paths
  for (const wf of affectedWatchFolders) {
    const nextWfPath = replacePathPrefix(wf.folder_path, resolvedOld, resolvedNew)
    if (fs.existsSync(nextWfPath)) {
      liveWatcher?.watchFolder(nextWfPath, {
        collectionId: wf.default_collection_id || '',
        mode: 'full',
      })
    }
  }
  liveWatcher?.watchFolder(resolvedNew, { mode: 'rename-only' })

  return {
    renamed: true,
    oldFolderPath: resolvedOld,
    newFolderPath: resolvedNew,
    updatedVideosCount: affectedVideos.length,
  }
}

function getUniqueDestPath(destDir, filename) {
  const parsed = path.parse(filename)
  let candidate = path.join(destDir, filename)
  let counter = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(destDir, `${parsed.name} (${counter})${parsed.ext}`)
    counter += 1
  }
  return candidate
}

async function moveFileSafe(srcPath, destPath) {
  try {
    await fsp.rename(srcPath, destPath)
    return { crossDrive: false }
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    // Cross-drive move (e.g. C:\Downloads -> G:\film\Ghibli): copy + verify size + remove source
    const srcStat = await fsp.stat(srcPath)
    await fsp.copyFile(srcPath, destPath)
    const dstStat = await fsp.stat(destPath)
    if (dstStat.size !== srcStat.size) {
      await fsp.rm(destPath, { force: true }).catch(() => {})
      throw new Error('Kiểm tra dung lượng sau khi sao chép khác ổ đĩa không khớp', { cause: err })
    }
    await fsp.rm(srcPath, { force: true })
    return { crossDrive: true }
  }
}

/**
 * Computes destination directory (and creates organized subfolder if requested) inside an existing base folder.
 */
export async function resolveOrganizedDestDir(
  baseDir,
  organizeBy = 'flat',
  { recordedAt = '', categoryName = '' } = {},
) {
  const resolvedBase = path.resolve(baseDir)
  if (!fs.existsSync(resolvedBase)) {
    throw new Error(`Thư mục đích không tồn tại: ${resolvedBase}`)
  }
  const st = await fsp.stat(resolvedBase)
  if (!st.isDirectory()) {
    throw new Error(`Đường dẫn đích không phải thư mục: ${resolvedBase}`)
  }

  let targetDir = resolvedBase
  if (organizeBy === 'year_month') {
    const parsed = recordedAt && !Number.isNaN(Date.parse(recordedAt)) ? new Date(recordedAt) : new Date()
    const yyyy = String(parsed.getFullYear())
    const mm = String(parsed.getMonth() + 1).padStart(2, '0')
    targetDir = path.join(resolvedBase, yyyy, mm)
  } else if (organizeBy === 'category') {
    const catLeaf = sanitizeFolderName(categoryName) || 'Khác'
    targetDir = path.join(resolvedBase, catLeaf)
  }

  if (targetDir !== resolvedBase) {
    await fsp.mkdir(targetDir, { recursive: true })
  }
  return targetDir
}

/**
 * Moves a video file (and its matching sidecar .srt/.vtt/.nfo files) into `destFolderPath`.
 * Safely handles cross-drive moves (EXDEV), UUID->clean filename restoration, collisions, and LiveWatcher suppression.
 */
export async function moveVideoFileToFolder({
  videoRow,
  destFolderPath,
  preferredFilename = '',
  liveWatcher,
}) {
  const srcPath = videoRow.storage_path ? path.resolve(videoRow.storage_path) : ''
  const resolvedDestDir = path.resolve(destFolderPath)

  if (!srcPath || !fs.existsSync(srcPath)) {
    return { moved: false, skippedReason: 'missing-source' }
  }
  if (!fs.existsSync(resolvedDestDir)) {
    throw new Error(`Thư mục đích không tồn tại: ${resolvedDestDir}`)
  }

  // Already in the destination directory
  if (normalizeCompare(path.dirname(srcPath)) === normalizeCompare(resolvedDestDir)) {
    return { moved: false, skippedReason: 'already-in-dest', newPath: srcPath }
  }

  const desiredName = preferredFilename
    ? path.basename(preferredFilename)
    : videoRow.filename
      ? path.basename(videoRow.filename)
      : path.basename(srcPath)
  const srcExt = path.extname(srcPath)
  const finalBase = path.extname(desiredName) ? desiredName : `${desiredName}${srcExt}`

  const destPath = getUniqueDestPath(resolvedDestDir, finalBase)
  liveWatcher?.suppressTemporarily(srcPath, 7000)
  liveWatcher?.suppressTemporarily(destPath, 7000)

  const { crossDrive } = await moveFileSafe(srcPath, destPath)

  // Move any matching sidecar files (.nfo, .srt, .vtt) sharing the same base name
  let sidecarsMoved = 0
  const srcParsed = path.parse(srcPath)
  const dstParsed = path.parse(destPath)
  for (const ext of SIDECAR_EXTENSIONS) {
    const sideSrc = path.join(srcParsed.dir, `${srcParsed.name}${ext}`)
    if (fs.existsSync(sideSrc)) {
      const sideDst = path.join(dstParsed.dir, `${dstParsed.name}${ext}`)
      if (!fs.existsSync(sideDst)) {
        try {
          await moveFileSafe(sideSrc, sideDst)
          sidecarsMoved += 1
        } catch {
          // Best-effort sidecar move
        }
      }
    }
  }

  liveWatcher?.watchFolder(resolvedDestDir, { mode: 'rename-only' })

  return {
    moved: true,
    oldPath: srcPath,
    newPath: destPath,
    newFilename: path.basename(destPath),
    crossDrive,
    sidecarsMoved,
  }
}

/**
 * Copies a video file (and its matching sidecars) as a backup into `destFolderPath` without altering the source.
 */
export async function copyVideoFileToFolder({
  videoRow,
  destFolderPath,
  preferredFilename = '',
  liveWatcher,
}) {
  const srcPath = videoRow.storage_path ? path.resolve(videoRow.storage_path) : ''
  const resolvedDestDir = path.resolve(destFolderPath)

  if (!srcPath || !fs.existsSync(srcPath)) {
    return { copied: false, skippedReason: 'missing-source' }
  }
  if (!fs.existsSync(resolvedDestDir)) {
    throw new Error(`Thư mục đích không tồn tại: ${resolvedDestDir}`)
  }

  const desiredName = preferredFilename
    ? path.basename(preferredFilename)
    : videoRow.filename
      ? path.basename(videoRow.filename)
      : path.basename(srcPath)
  const srcExt = path.extname(srcPath)
  const finalBase = path.extname(desiredName) ? desiredName : `${desiredName}${srcExt}`

  const destPath = getUniqueDestPath(resolvedDestDir, finalBase)
  liveWatcher?.suppressTemporarily(destPath, 7000)

  const srcStat = await fsp.stat(srcPath)
  await fsp.copyFile(srcPath, destPath)
  const dstStat = await fsp.stat(destPath)
  if (dstStat.size !== srcStat.size) {
    await fsp.rm(destPath, { force: true }).catch(() => {})
    throw new Error('Kiểm tra dung lượng sau khi sao lưu không khớp')
  }

  let sidecarsCopied = 0
  const srcParsed = path.parse(srcPath)
  const dstParsed = path.parse(destPath)
  for (const ext of SIDECAR_EXTENSIONS) {
    const sideSrc = path.join(srcParsed.dir, `${srcParsed.name}${ext}`)
    if (fs.existsSync(sideSrc)) {
      const sideDst = path.join(dstParsed.dir, `${dstParsed.name}${ext}`)
      if (!fs.existsSync(sideDst)) {
        try {
          await fsp.copyFile(sideSrc, sideDst)
          sidecarsCopied += 1
        } catch {
          // Best-effort sidecar copy
        }
      }
    }
  }

  return {
    copied: true,
    srcPath,
    destPath,
    destFilename: path.basename(destPath),
    sidecarsCopied,
  }
}
