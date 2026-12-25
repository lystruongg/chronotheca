import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

/**
 * Pure-Node ISO-BMFF (.mp4 / .m4v / .mov) metadata writer.
 * Safely writes standard iTunes / Windows Explorer metadata atoms inside moov/udta/meta/ilst:
 *   ©nam (Title), ©ART (Author/Artist), ©cmt (Comment/Description),
 *   ©gen (Genre/Tags), ©day (Year/Date)
 *
 * Safety guarantee: Never shifts mdat byte offsets!
 * - If moov is at the end of the file, replaces moov in place in a temporary copy.
 * - If moov precedes mdat, converts the original moov header type to 'free' (same size)
 *   and appends the updated moov at EOF, keeping every stco/co64 offset 100% intact.
 * - Always writes to a temp file and performs an atomic rename.
 */

const MANAGED_ILST_ATOMS = new Set(['\xA9nam', '\xA9ART', '\xA9cmt', '\xA9gen', '\xA9day'])

function readBoxHeader(buf, offset, end) {
  if (offset + 8 > end) return null
  const size32 = buf.readUInt32BE(offset)
  const type = buf.toString('latin1', offset + 4, offset + 8)
  if (size32 === 1) {
    if (offset + 16 > end) return null
    const size64 = Number(buf.readBigUInt64BE(offset + 8))
    return { offset, size: size64, headerSize: 16, type }
  }
  if (size32 === 0) {
    return { offset, size: end - offset, headerSize: 8, type }
  }
  if (size32 < 8 || offset + size32 > end) return null
  return { offset, size: size32, headerSize: 8, type }
}

function makeBox(type, payloadBuffers) {
  const payloads = Array.isArray(payloadBuffers) ? payloadBuffers : [payloadBuffers]
  const totalPayload = payloads.reduce((sum, b) => sum + b.length, 0)
  const totalSize = 8 + totalPayload
  const header = Buffer.alloc(8)
  header.writeUInt32BE(totalSize, 0)
  header.write(type, 4, 4, 'latin1')
  return Buffer.concat([header, ...payloads], totalSize)
}

function makeIlstTextItem(atomType, text) {
  const utf8 = Buffer.from(String(text), 'utf8')
  const dataHeader = Buffer.alloc(8)
  dataHeader.writeUInt32BE(1, 0) // Type 1 = UTF-8 text
  dataHeader.writeUInt32BE(0, 4) // Locale 0
  const dataBox = makeBox('data', [dataHeader, utf8])
  return makeBox(atomType, [dataBox])
}

function buildUpdatedMetaBox(existingMetaPayload, metadata) {
  const keptIlstChildren = []
  let existingHdlr = null
  const otherMetaChildren = []

  if (existingMetaPayload && existingMetaPayload.length >= 4) {
    // FullBox: 4 bytes version/flags
    let pos = 4
    while (pos + 8 <= existingMetaPayload.length) {
      const child = readBoxHeader(existingMetaPayload, pos, existingMetaPayload.length)
      if (!child) break
      const slice = existingMetaPayload.subarray(child.offset, child.offset + child.size)
      if (child.type === 'hdlr') {
        existingHdlr = slice
      } else if (child.type === 'ilst') {
        let ilstPos = child.offset + child.headerSize
        const ilstEnd = child.offset + child.size
        while (ilstPos + 8 <= ilstEnd) {
          const item = readBoxHeader(existingMetaPayload, ilstPos, ilstEnd)
          if (!item) break
          if (!MANAGED_ILST_ATOMS.has(item.type)) {
            keptIlstChildren.push(
              existingMetaPayload.subarray(item.offset, item.offset + item.size),
            )
          }
          ilstPos += item.size
        }
      } else if (child.type !== 'free') {
        otherMetaChildren.push(slice)
      }
      pos += child.size
    }
  }

  const hdlrBox =
    existingHdlr ||
    makeBox('hdlr', [
      Buffer.from([
        0, 0, 0, 0, // version/flags
        0, 0, 0, 0, // pre_defined
        0x6d, 0x64, 0x69, 0x72, // 'mdir'
        0x61, 0x70, 0x70, 0x6c, // 'appl'
        0, 0, 0, 0, 0, 0, 0, 0, 0, // reserved + empty name
      ]),
    ])

  const newItems = []
  if (metadata.title) newItems.push(makeIlstTextItem('\xA9nam', metadata.title))
  if (metadata.author) newItems.push(makeIlstTextItem('\xA9ART', metadata.author))
  if (metadata.description) newItems.push(makeIlstTextItem('\xA9cmt', metadata.description))
  if (metadata.genre) newItems.push(makeIlstTextItem('\xA9gen', metadata.genre))
  if (metadata.year) newItems.push(makeIlstTextItem('\xA9day', metadata.year))

  const ilstBox = makeBox('ilst', [...keptIlstChildren, ...newItems])
  const fullBoxFlags = Buffer.alloc(4, 0)
  return makeBox('meta', [fullBoxFlags, hdlrBox, ...otherMetaChildren, ilstBox])
}

function rebuildMoovWithMetadata(moovBuffer, metadata) {
  const moovHeader = readBoxHeader(moovBuffer, 0, moovBuffer.length)
  if (!moovHeader || moovHeader.type !== 'moov') {
    throw new Error('Cấu trúc moov không hợp lệ')
  }

  const moovChildren = []
  let existingUdtaPayload = null

  let pos = moovHeader.headerSize
  const end = moovBuffer.length
  while (pos + 8 <= end) {
    const child = readBoxHeader(moovBuffer, pos, end)
    if (!child) break
    if (child.type === 'udta') {
      existingUdtaPayload = moovBuffer.subarray(child.offset + child.headerSize, child.offset + child.size)
    } else {
      moovChildren.push(moovBuffer.subarray(child.offset, child.offset + child.size))
    }
    pos += child.size
  }

  const udtaChildren = []
  let existingMetaPayload = null
  if (existingUdtaPayload) {
    let uPos = 0
    while (uPos + 8 <= existingUdtaPayload.length) {
      const uChild = readBoxHeader(existingUdtaPayload, uPos, existingUdtaPayload.length)
      if (!uChild) break
      if (uChild.type === 'meta') {
        existingMetaPayload = existingUdtaPayload.subarray(
          uChild.offset + uChild.headerSize,
          uChild.offset + uChild.size,
        )
      } else {
        udtaChildren.push(existingUdtaPayload.subarray(uChild.offset, uChild.offset + uChild.size))
      }
      uPos += uChild.size
    }
  }

  const metaBox = buildUpdatedMetaBox(existingMetaPayload, metadata)
  const udtaBox = makeBox('udta', [...udtaChildren, metaBox])
  return makeBox('moov', [...moovChildren, udtaBox])
}

async function scanTopLevelBoxes(filePath) {
  const stat = await fsp.stat(filePath)
  const fileSize = stat.size
  const handle = await fsp.open(filePath, 'r')
  const boxes = []
  const hdrBuf = Buffer.alloc(16)

  try {
    let offset = 0
    while (offset + 8 <= fileSize) {
      const { bytesRead } = await handle.read(hdrBuf, 0, Math.min(16, fileSize - offset), offset)
      if (bytesRead < 8) break
      const size32 = hdrBuf.readUInt32BE(0)
      const type = hdrBuf.toString('latin1', 4, 8)
      let size = size32
      let headerSize = 8
      if (size32 === 1) {
        if (bytesRead < 16) break
        size = Number(hdrBuf.readBigUInt64BE(8))
        headerSize = 16
      } else if (size32 === 0) {
        size = fileSize - offset
      }
      if (!Number.isFinite(size) || size < 8 || offset + size > fileSize) break
      boxes.push({ offset, size, headerSize, type })
      offset += size
    }
  } finally {
    await handle.close()
  }

  return { fileSize, boxes }
}

function copyRangeToStream(srcPath, start, endInclusive, writable) {
  return new Promise((resolve, reject) => {
    if (endInclusive < start) {
      resolve()
      return
    }
    const rs = fs.createReadStream(srcPath, { start, end: endInclusive })
    rs.on('error', reject)
    rs.on('end', resolve)
    rs.pipe(writable, { end: false })
  })
}

export async function writeMp4MetadataNative(filePath, metadata) {
  const { fileSize, boxes } = await scanTopLevelBoxes(filePath)
  const hasFtyp = boxes.some((b) => b.type === 'ftyp')
  const moovBox = boxes.find((b) => b.type === 'moov')
  if (!hasFtyp || !moovBox) {
    return { ok: false, reason: 'not-standard-mp4' }
  }

  // Guard against unreasonably massive moov atoms (> 64MB)
  if (moovBox.size > 64 * 1024 * 1024) {
    return { ok: false, reason: 'moov-too-large' }
  }

  // Read original moov atom
  const handle = await fsp.open(filePath, 'r')
  const moovBuf = Buffer.alloc(moovBox.size)
  try {
    await handle.read(moovBuf, 0, moovBox.size, moovBox.offset)
  } finally {
    await handle.close()
  }

  const updatedMoov = rebuildMoovWithMetadata(moovBuf, metadata)
  const moovIsAtEnd = moovBox.offset + moovBox.size === fileSize
  const dir = path.dirname(filePath)
  const tmpPath = path.join(dir, `.chronotheca-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`)

  const ws = fs.createWriteStream(tmpPath)
  try {
    if (moovIsAtEnd) {
      // Stream everything before moov untouched, then append updated moov
      if (moovBox.offset > 0) {
        await copyRangeToStream(filePath, 0, moovBox.offset - 1, ws)
      }
      ws.write(updatedMoov)
    } else {
      // Keep mdat byte offsets untouched: turn old moov box type into 'free' and append new moov at EOF
      if (moovBox.offset > 0) {
        await copyRangeToStream(filePath, 0, moovBox.offset - 1, ws)
      }
      const freeMoovHeader = Buffer.from(moovBuf.subarray(0, moovBox.headerSize))
      freeMoovHeader.write('free', 4, 4, 'latin1')
      ws.write(freeMoovHeader)
      if (moovBox.size > moovBox.headerSize) {
        await copyRangeToStream(
          filePath,
          moovBox.offset + moovBox.headerSize,
          fileSize - 1,
          ws,
        )
      }
      ws.write(updatedMoov)
    }

    await new Promise((resolve, reject) => {
      ws.on('finish', resolve)
      ws.on('error', reject)
      ws.end()
    })

    const tmpStat = await fsp.stat(tmpPath)
    if (tmpStat.size < updatedMoov.length) {
      throw new Error('Kiểm tra toàn vẹn tệp tạm thất bại')
    }

    await fsp.rename(tmpPath, filePath)
    return { ok: true, engine: 'mp4-native' }
  } catch (err) {
    ws.destroy()
    await fsp.rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }
}
