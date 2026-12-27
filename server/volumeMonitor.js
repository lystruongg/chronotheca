import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const DRIVE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

export function extractDriveLetter(filePath) {
  if (!filePath || process.platform !== 'win32') return ''
  const match = /^([a-zA-Z]):[\\/]/.exec(path.resolve(filePath))
  return match ? `${match[1].toUpperCase()}:` : ''
}

export function extractVolumeRelPath(filePath) {
  if (!filePath) return ''
  const resolved = path.resolve(filePath)
  if (process.platform === 'win32') {
    const match = /^[a-zA-Z]:[\\/](.*)$/.exec(resolved)
    return match ? match[1] : ''
  }
  return resolved
}

export function rebuildPathForDrive(driveLetter, relPath) {
  if (!driveLetter) return relPath || ''
  const cleanDrive = driveLetter.endsWith(':') ? driveLetter : `${driveLetter}:`
  const cleanRel = String(relPath || '').replace(/^[\\/]+/, '')
  return cleanRel ? path.join(`${cleanDrive}\\`, cleanRel) : `${cleanDrive}\\`
}

/**
 * Pure Node.js < 0.2ms drive presence bitmask check (zero child processes).
 */
function computeDriveBitmask() {
  if (process.platform !== 'win32') return 'posix'
  let mask = ''
  for (const ch of DRIVE_LETTERS) {
    if (fs.existsSync(`${ch}:\\`)) mask += ch
  }
  return mask
}

/**
 * Uses Win32 kernel32 GetDriveTypeW + GetVolumeInformationW (no deprecated wmic)
 * to retrieve Volume Serial Number, Volume Label, and DriveType for all mounted drives.
 */
export async function probeMountedVolumes() {
  if (process.platform !== 'win32') return []

  const outFile = path.join(
    os.tmpdir(),
    `chronotheca-vols-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  )
  const outEscaped = outFile.replace(/'/g, "''")

  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ChronothecaVolWin32 {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  public static extern uint GetDriveTypeW(string lpRootPathName);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool GetVolumeInformationW(
    string lpRootPathName,
    StringBuilder lpVolumeNameBuffer,
    int nVolumeNameSize,
    out uint lpVolumeSerialNumber,
    out uint lpMaximumComponentLength,
    out uint lpFileSystemFlags,
    StringBuilder lpFileSystemNameBuffer,
    int nFileSystemNameSize
  );
}
"@

$vols = @()
foreach ($drive in [System.IO.DriveInfo]::GetDrives()) {
  try {
    if (-not $drive.IsReady) { continue }
    $root = $drive.Name
    $letter = $root.Substring(0, 2).ToUpper()
    $dtype = [int][ChronothecaVolWin32]::GetDriveTypeW($root)
    $labelBuf = New-Object System.Text.StringBuilder 261
    $fsBuf = New-Object System.Text.StringBuilder 261
    [uint32]$serial = 0
    [uint32]$maxComp = 0
    [uint32]$fsFlags = 0
    $ok = [ChronothecaVolWin32]::GetVolumeInformationW($root, $labelBuf, 261, [ref]$serial, [ref]$maxComp, [ref]$fsFlags, $fsBuf, 261)
    if ($ok -and $serial -ne 0) {
      $hexSerial = $serial.ToString("X8")
      $vols += @{
        driveLetter = $letter
        volumeSerial = $hexSerial
        label = $labelBuf.ToString().Trim()
        driveType = $dtype
        isRemovable = ($dtype -eq 2)
      }
    }
  } catch {}
}

$json = ConvertTo-Json -InputObject @($vols) -Compress
[System.IO.File]::WriteAllText('${outEscaped}', $json, [System.Text.UTF8Encoding]::new($false))
`

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: 15000 },
    )
    if (!fs.existsSync(outFile)) return []
    const raw = fs.readFileSync(outFile, 'utf8')
    const parsed = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  } finally {
    try {
      fs.rmSync(outFile, { force: true })
    } catch {
      // ignore
    }
  }
}

/**
 * Monitors removable USB drives / external SSDs using Volume Serial Number:
 * - Zero-CPU steady-state drive bitmask polling every 2.5s
 * - Auto-hides detached USB volumes cleanly without deleting any metadata
 * - Auto-remaps drive letters (e.g. G:\ -> H:\) on reconnect and fires incremental Delta Scan
 */
export class StorageVolumeMonitor {
  constructor({ db, onVolumeOffline, onVolumeOnline }) {
    this.db = db
    this.onVolumeOffline = onVolumeOffline
    this.onVolumeOnline = onVolumeOnline
    this.mountedByLetter = new Map() // 'G:' -> vol
    this.mountedBySerial = new Map() // 'A4B29F10' -> vol
    this.offlineSerials = new Set()
    this.lastBitmask = ''
    this.timer = null
    this.reconciling = false
  }

  getVolumeInfoForPath(filePath) {
    const driveLetter = extractDriveLetter(filePath)
    if (!driveLetter) return { volumeSerial: '', volumeRelPath: '' }
    const vol = this.mountedByLetter.get(driveLetter)
    if (!vol) return { volumeSerial: '', volumeRelPath: extractVolumeRelPath(filePath) }
    return {
      volumeSerial: vol.volumeSerial,
      volumeRelPath: extractVolumeRelPath(filePath),
    }
  }

  isSerialOffline(volumeSerial) {
    return Boolean(volumeSerial && this.offlineSerials.has(volumeSerial))
  }

  /**
   * Determines whether a video path resides on a detached removable/external drive
   * (distinct from a genuinely deleted file on a currently mounted drive).
   */
  isPathOnOfflineVolume(filePath, volumeSerial = '') {
    if (volumeSerial) {
      if (this.offlineSerials.has(volumeSerial)) return true
      const row = this.db
        .prepare(`SELECT is_online FROM storage_volumes WHERE volume_serial = ?`)
        .get(volumeSerial)
      if (row && row.is_online === 0) return true
    }
    if (process.platform === 'win32' && filePath) {
      const driveLetter = extractDriveLetter(filePath)
      const sysDrive = (process.env.SystemDrive || 'C:').toUpperCase()
      if (driveLetter && driveLetter !== sysDrive && !fs.existsSync(`${driveLetter}\\`)) {
        return true
      }
    }
    return false
  }

  getOfflineSerialList() {
    return Array.from(this.offlineSerials)
  }

  getAllTrackedVolumes() {
    return this.db
      .prepare(
        `SELECT volume_serial AS volumeSerial, label, drive_letter AS driveLetter,
                drive_type AS driveType, is_removable AS isRemovable,
                is_online AS isOnline, last_seen_at AS lastSeenAt
         FROM storage_volumes
         ORDER BY drive_letter ASC`,
      )
      .all()
      .map((v) => ({
        ...v,
        isRemovable: Boolean(v.isRemovable),
        isOnline: Boolean(v.isOnline),
      }))
  }

  async init() {
    this.lastBitmask = computeDriveBitmask()
    await this.reconcileVolumes({ isStartup: true })
    this.backfillMissingVolumeTags()

    if (process.platform === 'win32') {
      this.timer = setInterval(() => {
        if (this.reconciling) return
        const mask = computeDriveBitmask()
        if (mask !== this.lastBitmask) {
          this.lastBitmask = mask
          this.reconcileVolumes({ isStartup: false }).catch(() => {})
        }
      }, 2500)
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /**
   * Tags any existing videos, watch_folders, and collections whose drive is currently mounted
   * with their exact Volume Serial Number and drive-relative path.
   */
  backfillMissingVolumeTags() {
    if (this.mountedByLetter.size === 0) return

    const untaggedVideos = this.db
      .prepare(
        `SELECT id, storage_path FROM videos
         WHERE source_type = 'linked' AND (volume_serial IS NULL OR volume_serial = '')`,
      )
      .all()
    const updVid = this.db.prepare(
      `UPDATE videos SET volume_serial = ?, volume_rel_path = ? WHERE id = ?`,
    )
    for (const v of untaggedVideos) {
      const info = this.getVolumeInfoForPath(v.storage_path)
      if (info.volumeSerial) {
        updVid.run(info.volumeSerial, info.volumeRelPath, v.id)
      }
    }

    const untaggedFolders = this.db
      .prepare(
        `SELECT id, folder_path FROM watch_folders
         WHERE volume_serial IS NULL OR volume_serial = ''`,
      )
      .all()
    const updWf = this.db.prepare(
      `UPDATE watch_folders SET volume_serial = ?, volume_rel_path = ? WHERE id = ?`,
    )
    for (const f of untaggedFolders) {
      const info = this.getVolumeInfoForPath(f.folder_path)
      if (info.volumeSerial) {
        updWf.run(info.volumeSerial, info.volumeRelPath, f.id)
      }
    }

    const untaggedCols = this.db
      .prepare(
        `SELECT id, linked_folder_path FROM collections
         WHERE linked_folder_path != '' AND (linked_volume_serial IS NULL OR linked_volume_serial = '')`,
      )
      .all()
    const updCol = this.db.prepare(
      `UPDATE collections SET linked_volume_serial = ?, linked_volume_rel_path = ? WHERE id = ?`,
    )
    for (const c of untaggedCols) {
      const info = this.getVolumeInfoForPath(c.linked_folder_path)
      if (info.volumeSerial) {
        updCol.run(info.volumeSerial, info.volumeRelPath, c.id)
      }
    }
  }

  /**
   * Remaps all paths belonging to `volumeSerial` when Windows mounts the USB under a different drive letter (e.g. G: -> H:).
   */
  remapVolumeDriveLetter(volumeSerial, newDriveLetter) {
    const now = new Date().toISOString()
    let remappedVideos = 0

    const vids = this.db
      .prepare(
        `SELECT id, storage_path, volume_rel_path FROM videos WHERE volume_serial = ?`,
      )
      .all(volumeSerial)
    const updVid = this.db.prepare(
      `UPDATE videos SET storage_path = ?, updated_at = ? WHERE id = ?`,
    )

    const wfs = this.db
      .prepare(
        `SELECT id, folder_path, volume_rel_path FROM watch_folders WHERE volume_serial = ?`,
      )
      .all(volumeSerial)
    const updWf = this.db.prepare(`UPDATE watch_folders SET folder_path = ? WHERE id = ?`)

    const cols = this.db
      .prepare(
        `SELECT id, linked_folder_path, linked_volume_rel_path FROM collections WHERE linked_volume_serial = ?`,
      )
      .all(volumeSerial)
    const updCol = this.db.prepare(
      `UPDATE collections SET linked_folder_path = ?, updated_at = ? WHERE id = ?`,
    )

    this.db.exec('BEGIN')
    try {
      for (const v of vids) {
        const rel = v.volume_rel_path || extractVolumeRelPath(v.storage_path)
        if (!rel) continue
        const nextPath = rebuildPathForDrive(newDriveLetter, rel)
        if (nextPath !== v.storage_path) {
          updVid.run(nextPath, now, v.id)
          remappedVideos += 1
        }
      }
      for (const f of wfs) {
        const rel = f.volume_rel_path || extractVolumeRelPath(f.folder_path)
        const nextPath = rebuildPathForDrive(newDriveLetter, rel)
        if (nextPath !== f.folder_path) {
          updWf.run(nextPath, f.id)
        }
      }
      for (const c of cols) {
        const rel = c.linked_volume_rel_path || extractVolumeRelPath(c.linked_folder_path)
        const nextPath = rebuildPathForDrive(newDriveLetter, rel)
        if (nextPath !== c.linked_folder_path) {
          updCol.run(nextPath, now, c.id)
        }
      }
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }

    return remappedVideos
  }

  async reconcileVolumes({ isStartup = false } = {}) {
    if (this.reconciling) return
    this.reconciling = true
    try {
      const mounted = await probeMountedVolumes()
      const now = new Date().toISOString()

      const prevRows = this.db.prepare(`SELECT * FROM storage_volumes`).all()
      const prevBySerial = new Map(prevRows.map((r) => [r.volume_serial, r]))

      const nextByLetter = new Map()
      const nextBySerial = new Map()
      for (const vol of mounted) {
        nextByLetter.set(vol.driveLetter, vol)
        nextBySerial.set(vol.volumeSerial, vol)
      }

      const upsertVol = this.db.prepare(`
        INSERT INTO storage_volumes (volume_serial, label, drive_letter, drive_type, is_removable, is_online, last_seen_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(volume_serial) DO UPDATE SET
          label = excluded.label,
          drive_letter = excluded.drive_letter,
          drive_type = excluded.drive_type,
          is_removable = excluded.is_removable,
          is_online = 1,
          last_seen_at = excluded.last_seen_at
      `)
      const markOfflineStmt = this.db.prepare(
        `UPDATE storage_volumes SET is_online = 0 WHERE volume_serial = ?`,
      )

      const newlyOnline = []
      const newlyOffline = []

      for (const vol of mounted) {
        const prev = prevBySerial.get(vol.volumeSerial)
        const wasOffline = prev ? prev.is_online === 0 : false
        const oldDriveLetter = prev?.drive_letter || vol.driveLetter
        upsertVol.run(
          vol.volumeSerial,
          vol.label || '',
          vol.driveLetter,
          vol.driveType,
          vol.isRemovable ? 1 : 0,
          now,
        )

        let remappedCount = 0
        if (prev && oldDriveLetter && oldDriveLetter !== vol.driveLetter) {
          remappedCount = this.remapVolumeDriveLetter(vol.volumeSerial, vol.driveLetter)
        }

        if (!isStartup && (wasOffline || remappedCount > 0)) {
          newlyOnline.push({ vol, oldDriveLetter, remappedCount })
        }
      }

      const nextOfflineSet = new Set()
      for (const prev of prevRows) {
        if (!nextBySerial.has(prev.volume_serial)) {
          nextOfflineSet.add(prev.volume_serial)
          if (prev.is_online !== 0) {
            markOfflineStmt.run(prev.volume_serial)
            if (!isStartup) {
              newlyOffline.push({
                volumeSerial: prev.volume_serial,
                label: prev.label || '',
                driveLetter: prev.drive_letter || '',
              })
            }
          }
        }
      }

      this.mountedByLetter = nextByLetter
      this.mountedBySerial = nextBySerial
      this.offlineSerials = nextOfflineSet

      for (const off of newlyOffline) {
        await this.onVolumeOffline?.(off)
      }
      for (const on of newlyOnline) {
        await this.onVolumeOnline?.(on.vol, {
          oldDriveLetter: on.oldDriveLetter,
          remappedCount: on.remappedCount,
        })
      }
    } finally {
      this.reconciling = false
    }
  }
}
