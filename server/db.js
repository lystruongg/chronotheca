import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_CATEGORIES } from './categories.js'

export const DATA_DIR = process.env.CHRONOTHECA_DATA_DIR
  ? path.resolve(process.env.CHRONOTHECA_DATA_DIR)
  : path.resolve(process.cwd(), 'data')
export const VIDEOS_DIR = path.join(DATA_DIR, 'videos')
export const THUMBS_DIR = path.join(DATA_DIR, 'thumbnails')
export const SUBTITLES_DIR = path.join(DATA_DIR, 'subtitles')
export const DB_PATH = path.join(DATA_DIR, 'chronotheca.db')

for (const dir of [DATA_DIR, VIDEOS_DIR, THUMBS_DIR, SUBTITLES_DIR]) {
  fs.mkdirSync(dir, { recursive: true })
}

export const db = new DatabaseSync(DB_PATH)

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'uploaded',
    mime_type TEXT NOT NULL DEFAULT 'video/mp4',
    file_size INTEGER NOT NULL DEFAULT 0,
    file_hash TEXT,
    duration REAL NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    codec TEXT NOT NULL DEFAULT '',
    recorded_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_synced_at TEXT,
    thumbnail_file TEXT,
    preview_frames_json TEXT NOT NULL DEFAULT '[]',
    watch_position REAL NOT NULL DEFAULT 0,
    watch_count INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    last_watched_at TEXT,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    watch_later INTEGER NOT NULL DEFAULT 0,
    rating INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_videos_recorded_at ON videos(recorded_at DESC);
  CREATE INDEX IF NOT EXISTS idx_videos_created_at ON videos(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_videos_file_hash ON videos(file_hash);

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#e48ea6',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS video_tags (
    video_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    PRIMARY KEY (video_id, tag_id),
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#e48ea6',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS collection_videos (
    collection_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    PRIMARY KEY (collection_id, video_id),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS collection_tags (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    color TEXT NOT NULL DEFAULT '#e48ea6',
    created_at TEXT NOT NULL,
    UNIQUE (collection_id, name),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_collection_tags_col ON collection_tags(collection_id);

  CREATE TABLE IF NOT EXISTS collection_video_tags (
    collection_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    collection_tag_id TEXT NOT NULL,
    assigned_at TEXT NOT NULL,
    PRIMARY KEY (collection_id, video_id, collection_tag_id),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY (collection_tag_id) REFERENCES collection_tags(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_cvt_lookup ON collection_video_tags(collection_id, video_id);

  CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    time_sec REAL NOT NULL,
    label TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#e48ea6',
    created_at TEXT NOT NULL,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_bookmarks_video ON bookmarks(video_id, time_sec ASC);

  CREATE TABLE IF NOT EXISTS subtitles (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    label TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'vi',
    file_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS watch_folders (
    id TEXT PRIMARY KEY,
    folder_path TEXT NOT NULL UNIQUE,
    last_scanned_at TEXT,
    video_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    short_label TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#e48ea6',
    sort_order INTEGER NOT NULL DEFAULT 50,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS storage_volumes (
    volume_serial TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    drive_letter TEXT NOT NULL DEFAULT '',
    drive_type INTEGER NOT NULL DEFAULT 3,
    is_removable INTEGER NOT NULL DEFAULT 0,
    is_online INTEGER NOT NULL DEFAULT 1,
    last_seen_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS phone_delete_queue (
    id TEXT PRIMARY KEY,
    video_title TEXT NOT NULL DEFAULT '',
    phone_asset_name TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    recorded_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS phone_album_queue (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    album_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS phone_album_synced (
    video_id TEXT NOT NULL,
    album_name TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (video_id, album_name),
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS phone_albums (
    name TEXT PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'iphone',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
`)

// Safe schema migration for existing databases
const videoColumns = new Set(
  db.prepare(`PRAGMA table_info(videos)`).all().map((c) => c.name),
)
if (!videoColumns.has('author')) {
  db.exec(`ALTER TABLE videos ADD COLUMN author TEXT NOT NULL DEFAULT ''`)
}
if (!videoColumns.has('last_synced_at')) {
  db.exec(`ALTER TABLE videos ADD COLUMN last_synced_at TEXT`)
}
if (!videoColumns.has('category_id')) {
  db.exec(`ALTER TABLE videos ADD COLUMN category_id TEXT NOT NULL DEFAULT 'other'`)
}
if (!videoColumns.has('series_name')) {
  db.exec(`ALTER TABLE videos ADD COLUMN series_name TEXT NOT NULL DEFAULT ''`)
}
if (!videoColumns.has('volume_serial')) {
  db.exec(`ALTER TABLE videos ADD COLUMN volume_serial TEXT NOT NULL DEFAULT ''`)
}
if (!videoColumns.has('volume_rel_path')) {
  db.exec(`ALTER TABLE videos ADD COLUMN volume_rel_path TEXT NOT NULL DEFAULT ''`)
}
if (!videoColumns.has('phone_asset_name')) {
  db.exec(`ALTER TABLE videos ADD COLUMN phone_asset_name TEXT NOT NULL DEFAULT ''`)
}

const folderColumns = new Set(
  db.prepare(`PRAGMA table_info(watch_folders)`).all().map((c) => c.name),
)
if (!folderColumns.has('default_collection_id')) {
  db.exec(`ALTER TABLE watch_folders ADD COLUMN default_collection_id TEXT NOT NULL DEFAULT ''`)
}
if (!folderColumns.has('volume_serial')) {
  db.exec(`ALTER TABLE watch_folders ADD COLUMN volume_serial TEXT NOT NULL DEFAULT ''`)
}
if (!folderColumns.has('volume_rel_path')) {
  db.exec(`ALTER TABLE watch_folders ADD COLUMN volume_rel_path TEXT NOT NULL DEFAULT ''`)
}

const collectionColumns = new Set(
  db.prepare(`PRAGMA table_info(collections)`).all().map((c) => c.name),
)
if (!collectionColumns.has('cover_video_id')) {
  db.exec(`ALTER TABLE collections ADD COLUMN cover_video_id TEXT NOT NULL DEFAULT ''`)
}
if (!collectionColumns.has('cover_image_file')) {
  db.exec(`ALTER TABLE collections ADD COLUMN cover_image_file TEXT NOT NULL DEFAULT ''`)
}
if (!collectionColumns.has('linked_folder_path')) {
  db.exec(`ALTER TABLE collections ADD COLUMN linked_folder_path TEXT NOT NULL DEFAULT ''`)
}
if (!collectionColumns.has('linked_volume_serial')) {
  db.exec(`ALTER TABLE collections ADD COLUMN linked_volume_serial TEXT NOT NULL DEFAULT ''`)
}
if (!collectionColumns.has('linked_volume_rel_path')) {
  db.exec(`ALTER TABLE collections ADD COLUMN linked_volume_rel_path TEXT NOT NULL DEFAULT ''`)
}

db.exec(`CREATE INDEX IF NOT EXISTS idx_videos_category ON videos(category_id)`)

// Deduplicate any existing duplicate-name collections (case-insensitive) before creating unique index
const duplicateColGroups = db
  .prepare(
    `SELECT lower(trim(name)) AS norm_name, COUNT(*) AS cnt
     FROM collections
     GROUP BY lower(trim(name))
     HAVING cnt > 1`,
  )
  .all()

for (const grp of duplicateColGroups) {
  const cols = db
    .prepare(`SELECT id, name FROM collections WHERE lower(trim(name)) = ? ORDER BY created_at ASC`)
    .all(grp.norm_name)
  if (cols.length < 2) continue
  const keepId = cols[0].id
  for (let i = 1; i < cols.length; i += 1) {
    const dupId = cols[i].id
    db.prepare(
      `INSERT OR IGNORE INTO collection_videos (collection_id, video_id, position, added_at)
       SELECT ?, video_id, position, added_at FROM collection_videos WHERE collection_id = ?`,
    ).run(keepId, dupId)
    db.prepare(`DELETE FROM collections WHERE id = ?`).run(dupId)
  }
}

db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_name_nocase ON collections(lower(trim(name)))`)

// Seed built-in categories cleanly
const seedCategoryStmt = db.prepare(
  `INSERT OR IGNORE INTO categories (id, name, short_label, color, sort_order, is_builtin, created_at)
   VALUES (?, ?, ?, ?, ?, 1, ?)`,
)
const seedTime = new Date().toISOString()
for (const cat of DEFAULT_CATEGORIES) {
  seedCategoryStmt.run(cat.id, cat.name, cat.shortLabel, cat.color, cat.sortOrder, seedTime)
}

export function getCategoryById(categoryId) {
  const row =
    db
      .prepare(
        `SELECT id, name, short_label AS shortLabel, color, sort_order AS sortOrder, is_builtin AS isBuiltin
         FROM categories WHERE id = ?`,
      )
      .get(categoryId || 'other') ||
    db
      .prepare(
        `SELECT id, name, short_label AS shortLabel, color, sort_order AS sortOrder, is_builtin AS isBuiltin
         FROM categories WHERE id = 'other'`,
      )
      .get()
  return row
    ? { ...row, isBuiltin: Boolean(row.isBuiltin) }
    : { id: 'other', name: 'Khác', shortLabel: 'Khác', color: '#9e8c96', sortOrder: 99, isBuiltin: true }
}

export function listAllCategories() {
  return db
    .prepare(
      `SELECT id, name, short_label AS shortLabel, color, sort_order AS sortOrder, is_builtin AS isBuiltin
       FROM categories
       ORDER BY sort_order ASC, lower(name) ASC`,
    )
    .all()
    .map((c) => ({ ...c, isBuiltin: Boolean(c.isBuiltin) }))
}

export function getVideoCollectionTags(collectionId, videoId) {
  if (!collectionId) return []
  return db
    .prepare(
      `SELECT ct.id, ct.collection_id AS collectionId, ct.name, ct.color
       FROM collection_tags ct
       INNER JOIN collection_video_tags cvt ON cvt.collection_tag_id = ct.id
       WHERE cvt.collection_id = ? AND cvt.video_id = ?
       ORDER BY lower(ct.name) ASC`,
    )
    .all(collectionId, videoId)
}

export function hydrateVideo(row, { collectionId = '' } = {}) {
  if (!row) return null

  const tags = db
    .prepare(
      `SELECT t.id, t.name, t.color
       FROM tags t
       INNER JOIN video_tags vt ON vt.tag_id = t.id
       WHERE vt.video_id = ?
       ORDER BY t.name ASC`,
    )
    .all(row.id)

  const collections = db
    .prepare(
      `SELECT c.id, c.name, c.color
       FROM collections c
       INNER JOIN collection_videos cv ON cv.collection_id = c.id
       WHERE cv.video_id = ?
       ORDER BY c.name ASC`,
    )
    .all(row.id)

  const collectionTags = collectionId ? getVideoCollectionTags(collectionId, row.id) : []

  const bookmarkCount =
    db.prepare(`SELECT COUNT(*) AS cnt FROM bookmarks WHERE video_id = ?`).get(row.id)?.cnt ?? 0

  const subtitleCount =
    db.prepare(`SELECT COUNT(*) AS cnt FROM subtitles WHERE video_id = ?`).get(row.id)?.cnt ?? 0

  const volRow = row.volume_serial
    ? db
        .prepare(
          `SELECT label, drive_letter AS driveLetter, is_online AS isOnline, is_removable AS isRemovable
           FROM storage_volumes WHERE volume_serial = ?`,
        )
        .get(row.volume_serial)
    : null

  let isVolumeOffline = Boolean(volRow && volRow.isOnline === 0)
  let volumeDriveLetter = volRow?.driveLetter || ''
  if (!isVolumeOffline && process.platform === 'win32' && row.storage_path) {
    const driveMatch = /^([a-zA-Z]):[\\/]/.exec(row.storage_path)
    const sysDrive = (process.env.SystemDrive || 'C:').toUpperCase()
    if (driveMatch) {
      const letter = `${driveMatch[1].toUpperCase()}:`
      if (!volumeDriveLetter) volumeDriveLetter = letter
      if (letter !== sysDrive && !fs.existsSync(`${letter}\\`)) {
        isVolumeOffline = true
      }
    }
  }

  const fileMissing = isVolumeOffline
    ? false
    : !row.storage_path || !fs.existsSync(row.storage_path)

  let previewFrames = []
  try {
    const parsed = JSON.parse(row.preview_frames_json || '[]')
    if (Array.isArray(parsed)) {
      previewFrames = parsed
        .filter((name) => name && fs.existsSync(path.join(THUMBS_DIR, name)))
        .map((name) => `/media/thumb/${encodeURIComponent(name)}`)
    }
  } catch {
    previewFrames = []
  }

  const hasThumbOnDisk = Boolean(
    row.thumbnail_file && fs.existsSync(path.join(THUMBS_DIR, row.thumbnail_file)),
  )

  const category = getCategoryById(row.category_id || 'other')

  const syncedPhoneAlbums = db
    .prepare(`SELECT album_name FROM phone_album_synced WHERE video_id = ? ORDER BY album_name ASC`)
    .all(row.id)
    .map((r) => r.album_name)

  return {
    id: row.id,
    title: row.title,
    author: row.author || '',
    description: row.description,
    categoryId: category.id,
    category,
    seriesName: row.series_name || '',
    filename: row.filename,
    phoneAssetName: row.phone_asset_name || '',
    syncedPhoneAlbums,
    storagePath: row.storage_path,
    fileMissing,
    isVolumeOffline,
    volumeSerial: row.volume_serial || '',
    volumeLabel: volRow?.label || '',
    volumeDriveLetter,
    sourceType: row.source_type,
    mimeType: row.mime_type,
    fileSize: row.file_size,
    fileHash: row.file_hash,
    duration: row.duration,
    width: row.width,
    height: row.height,
    codec: row.codec,
    recordedAt: row.recorded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSyncedAt: row.last_synced_at || null,
    streamUrl: `/media/video/${encodeURIComponent(row.id)}`,
    thumbnailUrl: hasThumbOnDisk
      ? `/media/thumb/${encodeURIComponent(row.thumbnail_file)}?v=${encodeURIComponent(row.updated_at || '')}`
      : null,
    previewFrames,
    watchPosition: row.watch_position,
    watchCount: row.watch_count,
    completed: Boolean(row.completed),
    lastWatchedAt: row.last_watched_at,
    isFavorite: Boolean(row.is_favorite),
    watchLater: Boolean(row.watch_later),
    rating: row.rating,
    tags,
    collections,
    collectionTags,
    bookmarkCount,
    subtitleCount,
  }
}

export function hydrateVideoDetail(row, { collectionId = '' } = {}) {
  const base = hydrateVideo(row, { collectionId })
  if (!base) return null

  const bookmarks = db
    .prepare(
      `SELECT id, video_id AS videoId, time_sec AS timeSec, label, note, color, created_at AS createdAt
       FROM bookmarks
       WHERE video_id = ?
       ORDER BY time_sec ASC`,
    )
    .all(row.id)

  const subtitles = db
    .prepare(
      `SELECT id, video_id AS videoId, label, language, file_name AS fileName, created_at AS createdAt
       FROM subtitles
       WHERE video_id = ?
       ORDER BY created_at ASC`,
    )
    .all(row.id)
    .map((sub) => ({
      ...sub,
      url: `/media/subtitle/${encodeURIComponent(sub.fileName)}`,
    }))

  return {
    ...base,
    bookmarks,
    subtitles,
  }
}

export function getAppSetting(key, fallback = '') {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(String(key))
  return row ? row.value : fallback
}

export function setAppSetting(key, value) {
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(String(key), String(value ?? ''), now)
}
