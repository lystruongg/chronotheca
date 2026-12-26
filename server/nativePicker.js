import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const WIN_DPI_PRELUDE = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ChronothecaDpi {
  [DllImport("user32.dll")]
  public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();
  public static void Enable() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch {}
    try { SetProcessDPIAware(); } catch {}
  }
}
"@
[ChronothecaDpi]::Enable()
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
`

/**
 * Opens a native OS multi-select File Dialog so Chronotheca receives real absolute paths
 * (e.g. C:\Users\...\Downloads\okkkk.mp4) and links them directly without copying into data/.
 * Uses a UTF-8 temp file for output so Vietnamese / Thai / Chinese / Korean paths are 100% lossless.
 */
export async function openNativeVideoFilePicker({ initialDir = '' } = {}) {
  const defaultDir =
    initialDir && fs.existsSync(initialDir)
      ? initialDir
      : fs.existsSync(path.join(os.homedir(), 'Downloads'))
        ? path.join(os.homedir(), 'Downloads')
        : os.homedir()

  if (process.platform === 'win32') {
    const outFile = path.join(
      os.tmpdir(),
      `chronotheca-pick-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
    )
    const psScript = `
${WIN_DPI_PRELUDE}
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$owner.WindowState = 'Minimized'
$owner.ShowInTaskbar = $false

$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = 'Chọn video từ máy tính (Liên kết trực tiếp, không sao chép)'
$dialog.Filter = 'Video Files (*.mp4;*.webm;*.mov;*.m4v;*.mkv;*.avi;*.ogv)|*.mp4;*.webm;*.mov;*.m4v;*.mkv;*.avi;*.ogv|All Files (*.*)|*.*'
$dialog.Multiselect = $true
$dialog.InitialDirectory = '${defaultDir.replace(/'/g, "''")}'

$result = $dialog.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  $json = ConvertTo-Json -InputObject @($dialog.FileNames) -Compress
} else {
  $json = '[]'
}
[System.IO.File]::WriteAllText('${outFile.replace(/'/g, "''")}', $json, [System.Text.UTF8Encoding]::new($false))
`
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', encoded],
        { timeout: 300000 },
      )
      if (!fs.existsSync(outFile)) return []
      const raw = await fsp.readFile(outFile, 'utf8')
      const parsed = JSON.parse(raw || '[]')
      return Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string' && p.trim()) : []
    } finally {
      await fsp.rm(outFile, { force: true }).catch(() => {})
    }
  }

  if (process.platform === 'darwin') {
    const script =
      'set chosen to choose file with prompt "Chọn video" with multiple selections allowed\nset out to ""\nrepeat with f in chosen\nset out to out & POSIX path of f & linefeed\nend repeat\nreturn out'
    try {
      const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 300000 })
      return stdout
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
    } catch {
      return []
    }
  }

  throw new Error('Hệ điều hành hiện tại chưa hỗ trợ hộp thoại chọn tệp gốc')
}

/**
 * Opens a native OS Folder Picker Dialog and returns the selected absolute folder path or null.
 */
export async function openNativeFolderPicker({ initialDir = '' } = {}) {
  const defaultDir =
    initialDir && fs.existsSync(initialDir)
      ? initialDir
      : fs.existsSync(path.join(os.homedir(), 'Videos'))
        ? path.join(os.homedir(), 'Videos')
        : os.homedir()

  if (process.platform === 'win32') {
    const outFile = path.join(
      os.tmpdir(),
      `chronotheca-dir-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`,
    )
    const psScript = `
${WIN_DPI_PRELUDE}
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$owner.WindowState = 'Minimized'
$owner.ShowInTaskbar = $false

$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Chọn thư mục chứa video để liên kết với Chronotheca'
$dialog.SelectedPath = '${defaultDir.replace(/'/g, "''")}'
$dialog.ShowNewFolderButton = $false

$result = $dialog.ShowDialog($owner)
$owner.Dispose()
$selected = if ($result -eq [System.Windows.Forms.DialogResult]::OK) { $dialog.SelectedPath } else { '' }
[System.IO.File]::WriteAllText('${outFile.replace(/'/g, "''")}', $selected, [System.Text.UTF8Encoding]::new($false))
`
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    try {
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', encoded],
        { timeout: 300000 },
      )
      if (!fs.existsSync(outFile)) return null
      const selected = (await fsp.readFile(outFile, 'utf8')).trim()
      return selected || null
    } finally {
      await fsp.rm(outFile, { force: true }).catch(() => {})
    }
  }

  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync(
        'osascript',
        ['-e', 'POSIX path of (choose folder with prompt "Chọn thư mục video")'],
        { timeout: 300000 },
      )
      return stdout.trim() || null
    } catch {
      return null
    }
  }

  throw new Error('Hệ điều hành hiện tại chưa hỗ trợ hộp thoại chọn thư mục gốc')
}

async function computeHeadHash(filePath, byteLimit = 65536) {
  const handle = await fsp.open(filePath, 'r')
  try {
    const stat = await handle.stat()
    const len = Math.min(byteLimit, stat.size)
    const buf = Buffer.allocUnsafe(len)
    const { bytesRead } = await handle.read(buf, 0, len, 0)
    return crypto.createHash('sha256').update(buf.subarray(0, bytesRead)).digest('hex')
  } finally {
    await handle.close()
  }
}

/**
 * Resolves a browser-dragged file (filename + exact fileSize + optional 64KB head SHA-256)
 * back to its REAL file on disk across Downloads, Videos, Desktop, Documents, and known folders.
 * Allows zero-copy direct linking even on browser drag-and-drop!
 */
export async function resolveLocalFilePath({
  filename,
  fileSize,
  headHash = '',
  extraSearchDirs = [],
  excludeDir = '',
}) {
  const cleanName = path.basename(filename || '')
  const targetSize = Number(fileSize) || 0
  if (!cleanName || targetSize <= 0) return null

  const home = os.homedir()
  const excludeResolved = excludeDir ? path.resolve(excludeDir).toLowerCase() : ''

  const rootCandidates = [
    path.join(home, 'Downloads'),
    path.join(home, 'Videos'),
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
    ...extraSearchDirs,
  ]

  // Deduplicate existing directories
  const seenRoots = new Set()
  const roots = []
  for (const dir of rootCandidates) {
    if (!dir) continue
    const resolved = path.resolve(dir)
    const key = resolved.toLowerCase()
    if (seenRoots.has(key)) continue
    if (excludeResolved && key.startsWith(excludeResolved)) continue
    if (fs.existsSync(resolved)) {
      seenRoots.add(key)
      roots.push(resolved)
    }
  }

  const targetNameLower = cleanName.toLowerCase()

  async function verifyCandidate(fullPath) {
    let st
    try {
      st = await fsp.stat(fullPath)
      if (!st.isFile() || st.size !== targetSize) return false
    } catch {
      return false
    }
    if (!headHash) return true
    try {
      const actualHash = await computeHeadHash(fullPath)
      return actualHash === headHash.toLowerCase()
    } catch {
      return false
    }
  }

  // Pass 1: Immediate direct check in root folders (< 1ms)
  for (const root of roots) {
    const direct = path.join(root, cleanName)
    if (await verifyCandidate(direct)) {
      return direct
    }
  }

  // Pass 2: Breadth-first scan up to depth 3 inside root folders (fast, capped at 4000 entries)
  const queue = roots.map((dir) => ({ dir, depth: 0 }))
  let visited = 0
  const maxEntries = 4000

  while (queue.length > 0 && visited < maxEntries) {
    const { dir, depth } = queue.shift()
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      visited += 1
      if (visited > maxEntries) break
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue

      const fullPath = path.join(dir, entry.name)
      if (excludeResolved && fullPath.toLowerCase().startsWith(excludeResolved)) continue

      if (entry.isFile() && entry.name.toLowerCase() === targetNameLower) {
        if (await verifyCandidate(fullPath)) {
          return fullPath
        }
      } else if (entry.isDirectory() && depth < 3) {
        queue.push({ dir: fullPath, depth: depth + 1 })
      }
    }
  }

  return null
}
