import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { VIDEO_EXTENSIONS } from './media.js'

/**
 * Lightweight, native OS recursive folder watcher (uses fs.watch on Windows/macOS).
 * Debounces file-system events so large downloads (.crdownload -> .mp4) finish writing
 * before Chronotheca indexes them and notifies connected browsers via SSE.
 */
export class LiveFolderWatcher {
  constructor({ onVideoFileAdded, onVideoFileRemoved, onError }) {
    this.onVideoFileAdded = onVideoFileAdded
    this.onVideoFileRemoved = onVideoFileRemoved
    this.onError = onError
    this.watchers = new Map() // folderPath -> { watcher, collectionId }
    this.pendingTimers = new Map() // filePath -> timeoutId
    this.ignoredPaths = new Set() // temporarily ignore paths being renamed/written by Chronotheca itself
  }

  /**
   * Temporarily suppresses watcher events for a path while Chronotheca is renaming or rewriting metadata.
   */
  suppressTemporarily(filePath, durationMs = 4000) {
    if (!filePath) return
    const key = path.resolve(filePath).toLowerCase()
    this.ignoredPaths.add(key)
    setTimeout(() => this.ignoredPaths.delete(key), durationMs)
  }

  isSuppressed(filePath) {
    return this.ignoredPaths.has(path.resolve(filePath).toLowerCase())
  }

  watchFolder(folderPath, { collectionId = '', mode = 'full' } = {}) {
    const resolved = path.resolve(folderPath)
    if (!fs.existsSync(resolved)) return false
    if (this.watchers.has(resolved)) {
      const existing = this.watchers.get(resolved)
      // Upgrade rename-only (non-recursive) watcher to full (recursive) by recreating the OS watcher
      if (existing.mode !== 'full' && mode === 'full') {
        this.unwatchFolder(resolved)
      } else {
        if (collectionId !== undefined && mode === 'full') existing.collectionId = collectionId
        return true
      }
    }

    try {
      const watcher = fs.watch(
        resolved,
        {
          recursive:
            mode === 'full' && (process.platform === 'win32' || process.platform === 'darwin'),
        },
        (_eventType, rawFilename) => {
          if (!rawFilename) return
          const nameStr = String(rawFilename)
          const base = path.basename(nameStr)
          // Ignore hidden, temp, and partial download files
          if (
            base.startsWith('.') ||
            base.startsWith('~') ||
            /\.(tmp|crdownload|part|download|opdownload)$/i.test(base)
          ) {
            return
          }
          const ext = path.extname(base).toLowerCase()
          if (!VIDEO_EXTENSIONS.has(ext)) return

          const fullPath = path.join(resolved, nameStr)
          if (this.isSuppressed(fullPath)) return

          this.scheduleFileCheck(resolved, fullPath)
        },
      )

      watcher.on('error', (err) => {
        this.onError?.(resolved, err)
        this.unwatchFolder(resolved)
      })

      this.watchers.set(resolved, { watcher, collectionId, mode })
      return true
    } catch (err) {
      this.onError?.(resolved, err)
      return false
    }
  }

  unwatchFolder(folderPath) {
    const resolved = path.resolve(folderPath)
    const entry = this.watchers.get(resolved)
    if (!entry) return
    try {
      entry.watcher.close()
    } catch {
      // Ignore close error
    }
    this.watchers.delete(resolved)
  }

  getActiveCount() {
    let count = 0
    for (const entry of this.watchers.values()) {
      if (entry.mode === 'full') count += 1
    }
    return count
  }

  scheduleFileCheck(rootFolder, fullPath) {
    const key = path.resolve(fullPath).toLowerCase()
    if (this.pendingTimers.has(key)) {
      clearTimeout(this.pendingTimers.get(key))
    }

    const timer = setTimeout(async () => {
      this.pendingTimers.delete(key)
      if (this.isSuppressed(fullPath)) return

      const entry = this.watchers.get(rootFolder)
      const collectionId = entry?.collectionId || ''
      const mode = entry?.mode || 'full'

      if (!fs.existsSync(fullPath)) {
        await this.onVideoFileRemoved?.(fullPath)
        return
      }

      // Check file stability (size > 0 and readable) before indexing/rename-matching
      try {
        const s1 = await fsp.stat(fullPath)
        if (!s1.isFile() || s1.size === 0) return
        await new Promise((r) => setTimeout(r, 350))
        if (!fs.existsSync(fullPath)) return
        const s2 = await fsp.stat(fullPath)
        if (s2.size !== s1.size) {
          this.scheduleFileCheck(rootFolder, fullPath)
          return
        }
        const relSegments = path.relative(rootFolder, fullPath).split(path.sep).slice(0, -1)
        await this.onVideoFileAdded?.(fullPath, {
          rootFolder,
          collectionId,
          relSegments,
          mode,
        })
      } catch {
        // File might still be locked; wait for next event
      }
    }, 650)

    this.pendingTimers.set(key, timer)
  }

  closeAll() {
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer)
    }
    this.pendingTimers.clear()
    for (const entry of this.watchers.values()) {
      try {
        entry.watcher.close()
      } catch {
        // Ignore
      }
    }
    this.watchers.clear()
  }
}
