/**
 * Minimal, zero-dependency ISO/IEC 18004 QR Code matrix generator (Byte mode, ECC Level L, Versions 1-6).
 * Sufficient for up to 134 UTF-8 bytes (LAN URLs are typically 20-35 bytes) and 100% readable by iPhone & Android Camera.
 */

// GF(256) tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(ecLen) {
  let poly = [1]
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function rsComputeEc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen)
  const msg = new Uint8Array(data.length + ecLen)
  msg.set(data, 0)
  for (let i = 0; i < data.length; i++) {
    const coef = msg[i]
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= gfMul(gen[j], coef)
      }
    }
  }
  return msg.slice(data.length)
}

// Version specs for ECC Level L (single-block for v1-v5, 2 equal blocks for v6)
const VERSION_SPECS = [
  null,
  { ver: 1, size: 21, dataCw: 19, ecPerBlock: 7, blocks: 1, align: [] },
  { ver: 2, size: 25, dataCw: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
  { ver: 3, size: 29, dataCw: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
  { ver: 4, size: 33, dataCw: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
  { ver: 5, size: 37, dataCw: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
  { ver: 6, size: 41, dataCw: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
]

function encodeDataCodewords(bytes, spec) {
  const bits = []
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1)
  }

  // Byte mode indicator = 0100, character count (8 bits for versions 1-9)
  pushBits(0b0100, 4)
  pushBits(bytes.length, 8)
  for (const b of bytes) pushBits(b, 8)

  const maxBits = spec.dataCw * 8
  const termLen = Math.min(4, maxBits - bits.length)
  for (let i = 0; i < termLen; i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)

  const codewords = []
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j]
    codewords.push(val)
  }
  const padBytes = [0xec, 0x11]
  let p = 0
  while (codewords.length < spec.dataCw) {
    codewords.push(padBytes[p % 2])
    p++
  }

  if (spec.blocks === 1) {
    const ec = rsComputeEc(codewords, spec.ecPerBlock)
    return [...codewords, ...ec]
  }

  // Interleave equal blocks (Version 6 Level L: 2 blocks of 68 data + 18 EC each)
  const blockDataLen = spec.dataCw / spec.blocks
  const dataBlocks = []
  const ecBlocks = []
  for (let b = 0; b < spec.blocks; b++) {
    const slice = codewords.slice(b * blockDataLen, (b + 1) * blockDataLen)
    dataBlocks.push(slice)
    ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock))
  }
  const finalCw = []
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) finalCw.push(dataBlocks[b][i])
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) finalCw.push(ecBlocks[b][i])
  }
  return finalCw
}

// Precomputed BCH(15, 5) format strings for ECC Level L (bits 01) and mask 0..7, XORed with 0x5412
const FORMAT_BITS_L = [
  0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
]

function buildMatrix(spec, allCodewords, maskId) {
  const n = spec.size
  const mat = Array.from({ length: n }, () => new Array(n).fill(-1))
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n))

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return
    mat[r][c] = dark ? 1 : 0
    isFunc[r][c] = 1
  }

  // Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr
        const c = left + dc
        if (r < 0 || r >= n || c < 0 || c >= n) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        const dark =
          inOuter &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4))
        setFunc(r, c, dark)
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, n - 7)
  drawFinder(n - 7, 0)

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0)
    setFunc(i, 6, i % 2 === 0)
  }

  // Alignment patterns (Versions 2-6)
  if (spec.align.length >= 2) {
    const center = spec.align[spec.align.length - 1]
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1
        setFunc(center + dr, center + dc, dark)
      }
    }
  }

  // Reserve format info cells + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1
      isFunc[i][8] = 1
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][n - 1 - i] = 1
    isFunc[n - 1 - i][8] = 1
  }
  setFunc(n - 8, 8, true)

  // Place data bits in zigzag columns
  const allBits = []
  for (const cw of allCodewords) {
    for (let b = 7; b >= 0; b--) allBits.push((cw >> b) & 1)
  }

  const maskFn = (r, c) => {
    switch (maskId) {
      case 0:
        return (r + c) % 2 === 0
      case 1:
        return r % 2 === 0
      case 2:
        return c % 3 === 0
      case 3:
        return (r + c) % 3 === 0
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) === 0
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
      default:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    }
  }

  let bitIdx = 0
  let up = true
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < n; step++) {
      const r = up ? n - 1 - step : step
      for (let d = 0; d < 2; d++) {
        const c = right - d
        if (isFunc[r][c]) continue
        const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0
        mat[r][c] = maskFn(r, c) ? bit ^ 1 : bit
      }
    }
    up = !up
  }

  // Write 15-bit format string (MSB bit 14 -> LSB bit 0)
  const fmt = FORMAT_BITS_L[maskId]
  const fmtBit = (i) => ((fmt >> i) & 1) === 1
  const coords1 = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ]
  const coords2 = [
    [n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
    [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1],
  ]
  for (let i = 0; i < 15; i++) {
    const bit = fmtBit(14 - i) ? 1 : 0
    mat[coords1[i][0]][coords1[i][1]] = bit
    mat[coords2[i][0]][coords2[i][1]] = bit
  }

  return mat
}

function penaltyScore(mat) {
  const n = mat.length
  let score = 0
  for (let r = 0; r < n; r++) {
    let run = 1
    for (let c = 1; c < n; c++) {
      if (mat[r][c] === mat[r][c - 1]) run++
      else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    if (run >= 5) score += 3 + (run - 5)
  }
  for (let c = 0; c < n; c++) {
    let run = 1
    for (let r = 1; r < n; r++) {
      if (mat[r][c] === mat[r - 1][c]) run++
      else {
        if (run >= 5) score += 3 + (run - 5)
        run = 1
      }
    }
    if (run >= 5) score += 3 + (run - 5)
  }
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = mat[r][c]
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3
    }
  }
  return score
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''))
  const spec = VERSION_SPECS.slice(1).find((s) => bytes.length <= s.dataCw - 2)
  if (!spec) return null

  const codewords = encodeDataCodewords(bytes, spec)
  let best = null
  let bestScore = Infinity
  for (let mask = 0; mask < 8; mask++) {
    const mat = buildMatrix(spec, codewords, mask)
    const sc = penaltyScore(mat)
    if (sc < bestScore) {
      bestScore = sc
      best = mat
    }
  }
  return best
}

export function qrMatrixToSvgPath(matrix) {
  if (!matrix || matrix.length === 0) return ''
  const parts = []
  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r]
    for (let c = 0; c < row.length; c++) {
      if (row[c] === 1) {
        parts.push(`M${c},${r}h1v1h-1z`)
      }
    }
  }
  return parts.join('')
}
