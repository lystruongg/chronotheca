import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const VIRTUAL_ROOT_PREFIXES = [
  /^this pc\\/i,
  /^my computer\\/i,
  /^computer\\/i,
  /^máy tính này\\/i,
  /^may tinh nay\\/i,
  /^pc\\/i,
]

/**
 * Returns true if the input looks like a Windows Shell / MTP virtual path
 * (e.g. "This PC\Apple iPhone\Internal Storage\196912__").
 */
export function isMtpVirtualPath(rawPath) {
  const s = String(rawPath || '').trim()
  if (!s) return false
  // Normal drive letters (C:\...) or UNC network shares (\\server\share) are real filesystem paths
  if (/^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s)) return false
  if (VIRTUAL_ROOT_PREFIXES.some((re) => re.test(s))) return true
  if (/internal storage|apple iphone|dcim/i.test(s) && s.includes('\\')) return true
  return false
}

export function normalizeMtpSegments(rawPath) {
  let clean = String(rawPath || '').trim().replace(/\//g, '\\')
  for (const re of VIRTUAL_ROOT_PREFIXES) {
    clean = clean.replace(re, '')
  }
  return clean
    .split('\\')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function defaultMtpLocalDestination(rawPath, collectionName = '') {
  const segments = normalizeMtpSegments(rawPath)
  const leaf = (collectionName || segments[segments.length - 1] || 'Phone_Import')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .trim()
  const videosBase = fs.existsSync(path.join(os.homedir(), 'Videos'))
    ? path.join(os.homedir(), 'Videos')
    : os.homedir()
  return path.join(videosBase, 'Chronotheca Imports', leaf || 'Phone_Import')
}

async function runEncodedPowerShell(psScript, timeoutMs = 120000) {
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
  return execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', encoded],
    { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 },
  )
}

/**
 * Lists connected portable MTP/PTP devices (iPhone, Android, Cameras) under Windows "This PC"
 * along with their top-level storage folders.
 */
export async function listConnectedMtpDevices() {
  if (process.platform !== 'win32') return []
  const outFile = path.join(
    os.tmpdir(),
    `chronotheca-mtp-dev-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  )

  const psScript = `
$shell = New-Object -ComObject Shell.Application
$thisPc = $shell.NameSpace(17)
$devices = @()
if ($thisPc) {
  foreach ($item in $thisPc.Items()) {
    $itemPath = [string]$item.Path
    # Portable MTP/PTP devices have virtual ::{...} shell paths instead of drive letters like C:\\
    if ($item.IsFolder -and -not ($itemPath -match '^[A-Za-z]:\\\\')) {
      $subFolders = @()
      try {
        $devFolder = $item.GetFolder
        if (-not $devFolder) { $devFolder = $shell.NameSpace($itemPath) }
        if ($devFolder) {
          foreach ($storage in $devFolder.Items()) {
            if ($storage.IsFolder) {
              $storagePath = "This PC\\" + $item.Name + "\\" + $storage.Name
              $subFolders += @{ name = $storage.Name; path = $storagePath }
              try {
                $inner = $storage.GetFolder
                if (-not $inner) { $inner = $shell.NameSpace($storage.Path) }
                if ($inner) {
                  $count = 0
                  foreach ($child in $inner.Items()) {
                    if ($child.IsFolder -and $count -lt 30) {
                      $childPath = $storagePath + "\\" + $child.Name
                      $subFolders += @{
                        name = ($storage.Name + "\\" + $child.Name)
                        path = $childPath
                      }
                      $count++
                      # On iPhone/Android, photo/video buckets often sit inside DCIM
                      if ($child.Name -ieq 'DCIM') {
                        try {
                          $dcimFolder = $child.GetFolder
                          if (-not $dcimFolder) { $dcimFolder = $shell.NameSpace($child.Path) }
                          if ($dcimFolder) {
                            foreach ($bucket in $dcimFolder.Items()) {
                              if ($bucket.IsFolder -and $count -lt 45) {
                                $subFolders += @{
                                  name = ("DCIM\\" + $bucket.Name)
                                  path = ($childPath + "\\" + $bucket.Name)
                                }
                                $count++
                              }
                            }
                          }
                        } catch {}
                      }
                    }
                  }
                }
              } catch {}
            }
          }
        }
      } catch {}
      $devices += @{
        name = $item.Name
        type = $item.Type
        path = ("This PC\\" + $item.Name)
        folders = $subFolders
      }
    }
  }
}
$json = ConvertTo-Json -InputObject @($devices) -Depth 5 -Compress
[System.IO.File]::WriteAllText('${outFile.replace(/'/g, "''")}', $json, [System.Text.UTF8Encoding]::new($false))
`

  try {
    await runEncodedPowerShell(psScript, 25000)
    if (!fs.existsSync(outFile)) return []
    const raw = await fsp.readFile(outFile, 'utf8')
    const parsed = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  } finally {
    await fsp.rm(outFile, { force: true }).catch(() => {})
  }
}

/**
 * Copies video files from a Windows MTP virtual path (e.g. "This PC\Apple iPhone\Internal Storage\196912__")
 * into a real local destination directory so Chronotheca can play, seek, rename, and keep them
 * even after unplugging the USB cable. Skips files already copied previously.
 */
export async function importVideosFromMtpPath(rawMtpPath, localDestDir) {
  if (process.platform !== 'win32') {
    throw new Error('Nhập trực tiếp từ đường dẫn thiết bị MTP hiện chỉ hỗ trợ trên Windows')
  }

  const segments = normalizeMtpSegments(rawMtpPath)
  if (segments.length === 0) {
    throw new Error('Đường dẫn thiết bị điện thoại không hợp lệ')
  }

  const resolvedDest = path.resolve(localDestDir)
  fs.mkdirSync(resolvedDest, { recursive: true })

  const outFile = path.join(
    os.tmpdir(),
    `chronotheca-mtp-imp-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  )
  const segmentsJson = JSON.stringify(segments).replace(/'/g, "''")
  const destEscaped = resolvedDest.replace(/'/g, "''")
  const outEscaped = outFile.replace(/'/g, "''")

  const psScript = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject Shell.Application
$folder = $shell.NameSpace(17)
$segments = ConvertFrom-Json '${segmentsJson}'

function Open-ShellChildFolder($shellObj, $itemObj) {
  $f = $itemObj.GetFolder
  if (-not $f -and $itemObj.Path) {
    $f = $shellObj.NameSpace($itemObj.Path)
  }
  return $f
}

$stepIndex = 0
foreach ($seg in $segments) {
  if (-not $folder) { break }
  $items = @($folder.Items())
  if ($items.Count -eq 0 -and $stepIndex -eq 1) {
    $res = @{ ok = $false; error = "Đã thấy thiết bị '$($segments[0])' nhưng bộ nhớ đang bị khóa. Hãy mở khóa màn hình iPhone/Android, bấm 'Tin cậy' (Trust) / 'Cho phép' trên điện thoại rồi thử lại." }
    [System.IO.File]::WriteAllText('${outEscaped}', (ConvertTo-Json $res -Compress), [System.Text.UTF8Encoding]::new($false))
    exit 0
  }

  $matched = $null
  foreach ($item in $items) {
    if ($item.Name -ieq $seg) {
      $matched = $item
      break
    }
  }

  # Alias match for English/Vietnamese Internal Storage label
  if (-not $matched -and ($seg -ieq 'Internal Storage' -or $seg -ieq 'Bộ nhớ trong')) {
    foreach ($item in $items) {
      if ($item.Name -ieq 'Internal Storage' -or $item.Name -ieq 'Bộ nhớ trong' -or $item.Name -ilike '*Storage*') {
        $matched = $item
        break
      }
    }
  }

  # Fallback: on iPhone MTP, folders like 196912__ or 202501__ sometimes live inside DCIM even if Explorer omits DCIM
  if (-not $matched) {
    foreach ($item in $items) {
      if ($item.IsFolder -and $item.Name -ieq 'DCIM') {
        $dcim = Open-ShellChildFolder $shell $item
        if ($dcim) {
          foreach ($sub in $dcim.Items()) {
            if ($sub.Name -ieq $seg) {
              $matched = $sub
              break
            }
          }
        }
      }
      if ($matched) { break }
    }
  }

  if (-not $matched) {
    $avail = ($items | Select-Object -First 8 | ForEach-Object { $_.Name }) -join ', '
    $hint = if ($avail) { " (Các mục thấy được: $avail)" } else { '' }
    $res = @{ ok = $false; error = "Không tìm thấy mục '$seg' trên thiết bị.$hint Hãy kiểm tra cáp USB, mở khóa màn hình điện thoại và chọn 'Tin cậy' (Trust)." }
    [System.IO.File]::WriteAllText('${outEscaped}', (ConvertTo-Json $res -Compress), [System.Text.UTF8Encoding]::new($false))
    exit 0
  }
  $folder = Open-ShellChildFolder $shell $matched
  $stepIndex++
}

if (-not $folder) {
  $res = @{ ok = $false; error = "Không thể mở thư mục trên thiết bị điện thoại." }
  [System.IO.File]::WriteAllText('${outEscaped}', (ConvertTo-Json $res -Compress), [System.Text.UTF8Encoding]::new($false))
  exit 0
}

$destPath = '${destEscaped}'
$destShell = $shell.NameSpace($destPath)
if (-not $destShell) {
  $res = @{ ok = $false; error = "Không thể mở thư mục đích cục bộ: $destPath" }
  [System.IO.File]::WriteAllText('${outEscaped}', (ConvertTo-Json $res -Compress), [System.Text.UTF8Encoding]::new($false))
  exit 0
}

$existingBaseNames = @{}
Get-ChildItem -LiteralPath $destPath -File -ErrorAction SilentlyContinue | ForEach-Object {
  $existingBaseNames[$_.Name.ToLower()] = $true
  $existingBaseNames[$_.BaseName.ToLower()] = $true
}

$videoExtRegex = '\\.(mp4|mov|m4v|webm|mkv|avi|ogv|3gp)$'
$videoTypeRegex = '(mp4|mov|quicktime|video|movie|m4v|mkv|avi|3gp|mpeg-4)'

$copied = 0
$skippedExisting = 0
$foundVideos = 0

function Scan-MtpFolder($curFolder, $depth) {
  if (-not $curFolder -or $depth -gt 3) { return }
  foreach ($item in $curFolder.Items()) {
    if ($item.IsFolder) {
      try {
        $subF = Open-ShellChildFolder $shell $item
        Scan-MtpFolder $subF ($depth + 1)
      } catch {}
      continue
    }

    $name = [string]$item.Name
    $typeStr = [string]$item.Type
    $kind = ''
    try {
      $ep = $item.ExtendedProperty("System.Kind")
      if ($ep) { $kind = ($ep -join ',').ToLower() }
    } catch {}

    $isVideo = ($name -imatch $videoExtRegex) -or ($kind -like '*video*') -or ($typeStr -imatch $videoTypeRegex)
    if (-not $isVideo) { continue }

    $script:foundVideos++
    $nameLower = $name.ToLower()
    $baseLower = [System.IO.Path]::GetFileNameWithoutExtension($name).ToLower()
    if ($existingBaseNames.ContainsKey($nameLower) -or $existingBaseNames.ContainsKey($baseLower)) {
      $script:skippedExisting++
      continue
    }

    $beforeCount = (Get-ChildItem -LiteralPath $destPath -File -ErrorAction SilentlyContinue | Measure-Object).Count
    # Flags: 4 (no progress dialog) + 16 (yes to all) + 1024 (no error UI)
    $destShell.CopyHere($item, 1044)

    # Wait briefly for Windows MTP transfer of this clip to land and stabilize
    $waited = 0
    while ($waited -lt 60000) {
      Start-Sleep -Milliseconds 300
      $waited += 300
      $nowFiles = @(Get-ChildItem -LiteralPath $destPath -File -ErrorAction SilentlyContinue)
      if ($nowFiles.Count -gt $beforeCount) {
        $newest = $nowFiles | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($newest) {
          $s1 = $newest.Length
          Start-Sleep -Milliseconds 350
          $newest.Refresh()
          if ($newest.Length -gt 0 -and $newest.Length -eq $s1) {
            $existingBaseNames[$newest.Name.ToLower()] = $true
            $existingBaseNames[$newest.BaseName.ToLower()] = $true
            break
          }
        }
      }
    }
    $script:copied++
  }
}

Scan-MtpFolder $folder 0

$result = @{
  ok = $true
  foundVideos = $foundVideos
  copied = $copied
  skippedExisting = $skippedExisting
  localDestDir = $destPath
}
[System.IO.File]::WriteAllText('${outEscaped}', (ConvertTo-Json $result -Compress), [System.Text.UTF8Encoding]::new($false))
`

  try {
    await runEncodedPowerShell(psScript, 600000)
    if (!fs.existsSync(outFile)) {
      throw new Error('Quá trình đọc thư mục điện thoại bị gián đoạn')
    }
    const raw = await fsp.readFile(outFile, 'utf8')
    const parsed = JSON.parse(raw || '{}')
    if (!parsed.ok) {
      throw new Error(parsed.error || 'Không thể đọc thư mục từ điện thoại')
    }
    return parsed
  } finally {
    await fsp.rm(outFile, { force: true }).catch(() => {})
  }
}
