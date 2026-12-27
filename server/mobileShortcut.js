import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { sanitizeFilename } from './media.js'

const EXT_BY_MIME = {
  'video/quicktime': '.mov',
  'video/mp4': '.mp4',
  'video/x-m4v': '.m4v',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'video/3gpp': '.3gp',
  'video/x-msvideo': '.avi',
}

async function detectExtensionFromMagicBytes(filePath, mimeType = '') {
  const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase()
  if (EXT_BY_MIME[cleanMime]) return EXT_BY_MIME[cleanMime]

  try {
    const fd = await fsp.open(filePath, 'r')
    try {
      const buf = Buffer.alloc(16)
      const { bytesRead } = await fd.read(buf, 0, 16, 0)
      if (bytesRead >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
        const brand = buf.toString('ascii', 8, 12).toLowerCase()
        if (brand.startsWith('qt')) return '.mov'
        if (brand.startsWith('m4v')) return '.m4v'
        if (brand.startsWith('3gp')) return '.3gp'
        return '.mp4'
      }
      if (bytesRead >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
        return '.mkv'
      }
    } finally {
      await fd.close()
    }
  } catch {
    // ignore
  }
  return '.mp4'
}

function parseContentDispositionFilename(headerVal = '') {
  const str = String(headerVal || '')
  // RFC 5987 filename*=UTF-8''...
  const starMatch = /filename\*\s*=\s*(?:UTF-8'')?([^;\r\n]+)/i.exec(str)
  if (starMatch) {
    try {
      return decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ''))
    } catch {
      return starMatch[1].trim().replace(/^"|"$/g, '')
    }
  }
  const plainMatch = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(str)
  if (plainMatch) {
    return (plainMatch[1] || plainMatch[2] || '').trim()
  }
  return ''
}

function parseFieldName(headerVal = '') {
  const m = /\bname\s*=\s*"([^"]+)"|\bname\s*=\s*([^;\r\n]+)/i.exec(String(headerVal || ''))
  return (m?.[1] || m?.[2] || '').trim()
}

/**
 * Memory-safe streaming parser for multipart/form-data (handles multi-GB 4K iPhone videos with <64KB RAM).
 */
async function receiveMultipartToTemp(req, boundary, tempDir) {
  const boundaryBuf = Buffer.from(`--${boundary}`, 'latin1')
  const crlfBoundaryBuf = Buffer.from(`\r\n--${boundary}`, 'latin1')
  const headerSepBuf = Buffer.from('\r\n\r\n', 'latin1')

  const fields = {}
  let fileInfo = null
  let currentFileStream = null
  let currentFieldName = ''
  let currentFieldChunks = []
  let currentFieldBytes = 0

  let state = 'preamble' // 'preamble' | 'headers' | 'file-body' | 'field-body' | 'done'
  let carry = Buffer.alloc(0)

  const closeCurrentStream = () =>
    new Promise((resolve, reject) => {
      if (!currentFileStream) return resolve()
      const s = currentFileStream
      currentFileStream = null
      s.on('error', reject)
      s.end(() => resolve())
    })

  const writeStreamChunk = (buf) =>
    new Promise((resolve, reject) => {
      if (!buf.length || !currentFileStream) return resolve()
      if (!currentFileStream.write(buf)) {
        currentFileStream.once('drain', resolve)
        currentFileStream.once('error', reject)
      } else {
        resolve()
      }
    })

  try {
    for await (const rawChunk of req) {
      carry = carry.length > 0 ? Buffer.concat([carry, rawChunk]) : rawChunk

      while (state !== 'done') {
        if (state === 'preamble') {
          const idx = carry.indexOf(boundaryBuf)
          if (idx === -1) {
            if (carry.length > boundaryBuf.length) {
              carry = carry.subarray(carry.length - boundaryBuf.length)
            }
            break
          }
          const after = idx + boundaryBuf.length
          if (carry.length < after + 2) break
          if (carry[after] === 0x2d && carry[after + 1] === 0x2d) {
            state = 'done'
            break
          }
          // Skip CRLF after opening boundary
          const skip = carry[after] === 0x0d && carry[after + 1] === 0x0a ? after + 2 : after
          carry = carry.subarray(skip)
          state = 'headers'
        } else if (state === 'headers') {
          const sepIdx = carry.indexOf(headerSepBuf)
          if (sepIdx === -1) break
          const headerText = carry.subarray(0, sepIdx).toString('utf8')
          carry = carry.subarray(sepIdx + 4)

          const headers = {}
          for (const line of headerText.split('\r\n')) {
            const colon = line.indexOf(':')
            if (colon > 0) {
              headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
            }
          }

          const disp = headers['content-disposition'] || ''
          const partFilename = parseContentDispositionFilename(disp)
          const partName = parseFieldName(disp)
          const partMime = headers['content-type'] || ''
          const looksLikeFile =
            Boolean(partFilename) ||
            partMime.toLowerCase().startsWith('video/') ||
            partMime.toLowerCase() === 'application/octet-stream'

          if (looksLikeFile && !fileInfo) {
            const tempPath = path.join(tempDir, `chronotheca-sc-${crypto.randomUUID()}.bin`)
            currentFileStream = fs.createWriteStream(tempPath)
            fileInfo = {
              tempPath,
              rawFilename: partFilename,
              mimeType: partMime,
            }
            state = 'file-body'
          } else {
            currentFieldName = partName
            currentFieldChunks = []
            currentFieldBytes = 0
            state = 'field-body'
          }
        } else if (state === 'file-body' || state === 'field-body') {
          const bIdx = carry.indexOf(crlfBoundaryBuf)
          if (bIdx === -1) {
            const keep = crlfBoundaryBuf.length + 2
            if (carry.length > keep) {
              const flush = carry.subarray(0, carry.length - keep)
              carry = carry.subarray(carry.length - keep)
              if (state === 'file-body') {
                await writeStreamChunk(flush)
              } else if (currentFieldBytes < 8192) {
                currentFieldChunks.push(flush)
                currentFieldBytes += flush.length
              }
            }
            break
          }

          const before = carry.subarray(0, bIdx)
          if (state === 'file-body') {
            await writeStreamChunk(before)
            await closeCurrentStream()
          } else if (currentFieldName) {
            if (currentFieldBytes < 8192) currentFieldChunks.push(before)
            fields[currentFieldName] = Buffer.concat(currentFieldChunks).toString('utf8').trim()
          }

          const after = bIdx + crlfBoundaryBuf.length
          if (carry.length < after + 2) {
            // Keep boundary markers intact until next chunk confirms -- or \r\n
            carry = carry.subarray(bIdx)
            state = 'preamble'
            break
          }
          if (carry[after] === 0x2d && carry[after + 1] === 0x2d) {
            state = 'done'
            break
          }
          const skip = carry[after] === 0x0d && carry[after + 1] === 0x0a ? after + 2 : after
          carry = carry.subarray(skip)
          state = 'headers'
        }
      }
    }
    await closeCurrentStream()
  } catch (err) {
    await closeCurrentStream().catch(() => {})
    if (fileInfo?.tempPath) {
      await fsp.rm(fileInfo.tempPath, { force: true }).catch(() => {})
    }
    throw err
  }

  return { fileInfo, fields }
}

/**
 * Receives an uploaded video from iOS Shortcuts in EITHER:
 *  - Request Body = Form (multipart/form-data), OR
 *  - Request Body = File (raw binary stream)
 * Writes into a temp file with O(1) RAM and returns normalized filename, mimeType, fields, and tempPath.
 */
export async function receiveShortcutUpload(req, url) {
  const contentType = String(req.headers['content-type'] || '')
  const tempDir = os.tmpdir()

  const boundaryMatch = /multipart\/form-data[\s\S]*?boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(
    contentType,
  )

  let tempPath
  let rawFilename = ''
  let mimeType
  let fields = {}

  if (boundaryMatch) {
    const boundary = boundaryMatch[1] || boundaryMatch[2]
    const parsed = await receiveMultipartToTemp(req, boundary, tempDir)
    fields = parsed.fields || {}
    if (!parsed.fileInfo) {
      throw new Error('Không tìm thấy tệp video trong dữ liệu gửi lên từ Phím tắt')
    }
    tempPath = parsed.fileInfo.tempPath
    rawFilename = parsed.fileInfo.rawFilename || ''
    mimeType = parsed.fileInfo.mimeType || ''
  } else {
    tempPath = path.join(tempDir, `chronotheca-sc-${crypto.randomUUID()}.bin`)
    try {
      await pipeline(req, fs.createWriteStream(tempPath))
    } catch (err) {
      await fsp.rm(tempPath, { force: true }).catch(() => {})
      throw new Error('Kết nối bị ngắt trong lúc gửi video từ điện thoại', { cause: err })
    }
    mimeType = contentType.split(';')[0].trim()
  }

  // Determine best filename from query, headers, Content-Disposition, or fallback timestamp + magic-byte ext
  let qFilename = url.searchParams.get('filename') || url.searchParams.get('assetName') || ''
  const rawHeaderName = req.headers['x-file-name'] || req.headers['x-asset-name']
  if (!qFilename && rawHeaderName) {
    try {
      qFilename = decodeURIComponent(String(rawHeaderName))
    } catch {
      qFilename = String(rawHeaderName)
    }
  }
  const dispFilename = parseContentDispositionFilename(req.headers['content-disposition'])
  const chosenRaw = (
    rawFilename ||
    qFilename ||
    dispFilename ||
    fields.assetName ||
    fields.filename ||
    ''
  ).trim()

  // Preserve original iPhone Photos asset name (stem without extension, e.g. "IMG_4821")
  // so deleting the video later on Chronotheca Web can queue an exact Photos match on iPhone!
  const phoneAssetName = chosenRaw
    ? path.parse(chosenRaw.replace(/[\\/]+/g, ' ').trim()).name.trim()
    : ''

  const detectedExt = await detectExtensionFromMagicBytes(tempPath, mimeType)
  let filename
  if (chosenRaw) {
    const sanitized = sanitizeFilename(chosenRaw)
    filename = path.extname(sanitized) ? sanitized : `${sanitized}${detectedExt}`
  } else {
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace('T', '_')
      .slice(0, 15)
    filename = `iPhone_${stamp}${detectedExt}`
  }

  return {
    tempPath,
    filename,
    phoneAssetName,
    mimeType: mimeType || 'video/mp4',
    fields,
  }
}

export async function moveTempFileSafe(srcPath, destPath) {
  try {
    await fsp.rename(srcPath, destPath)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    const srcStat = await fsp.stat(srcPath)
    await fsp.copyFile(srcPath, destPath)
    const dstStat = await fsp.stat(destPath)
    if (dstStat.size !== srcStat.size) {
      await fsp.rm(destPath, { force: true }).catch(() => {})
      throw new Error('Lỗi kiểm tra dung lượng tệp sau khi lưu sang ổ đích', { cause: err })
    }
    await fsp.rm(srcPath, { force: true })
  }
}
