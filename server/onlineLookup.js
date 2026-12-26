import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'

const FETCH_HEADERS = {
  'User-Agent': 'Chronotheca/1.0 (Local Personal Video Archive; https://localhost)',
  Accept: 'application/json, text/plain, */*',
}

function fetchWithTimeout(url, timeoutMs = 5500, extraHeaders = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, {
    signal: controller.signal,
    redirect: 'follow',
    headers: { ...FETCH_HEADERS, ...extraHeaders },
  }).finally(() => clearTimeout(timer))
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function cleanLookupQuery(raw) {
  let text = String(raw || '').trim()
  if (!text) return ''
  // Preserve full URLs (e.g. YouTube)
  if (/^https?:\/\//i.test(text)) return text

  text = text
    .replace(/\.(mp4|mkv|webm|mov|m4v|avi|ogv)$/i, '')
    .replace(/^\(\d+\)\s*/g, '')
    .replace(/\b20\d{6}\b/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(
      /\b(vietsub|engsub|full\s*hd|fhd|uhd|4k|2160p|1080p|720p|480p|lồng\s*tiếng|thuyết\s*minh|see\s*more|xem\s*phim|tại\s*subnhanh|phim\s*hay|official\s*m\/?v|music\s*video)\b/gi,
      ' ',
    )
    .replace(/\b(tập|tap|ep|episode|part|p)\s*\.?\s*\d+\b/gi, ' ')
    .replace(/\s*[-–—|]+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return text || String(raw || '').trim()
}

function inferCategoryHint(text, fallback = '') {
  const lower = String(text || '').toLowerCase()
  if (/(music video|mv|song|single|album|ca sĩ|nhóm nhạc|girl group|boy band)/i.test(lower)) return 'mv'
  if (/(variety|reality|gameshow|game show|talk show|chương trình truyền hình thực tế|trò chơi truyền hình)/i.test(lower))
    return 'reality'
  if (/(film|movie|anime|phim điện ảnh|phim hoạt hình|phim truyền hình|studio ghibli)/i.test(lower))
    return 'movie'
  if (/(concert|live|tour|sân khấu|biểu diễn)/i.test(lower)) return 'live'
  return fallback
}

function extractYouTubeId(urlStr) {
  try {
    const u = new URL(urlStr)
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').split('/')[0] || ''
    }
    if (u.hostname.includes('youtube.com')) {
      if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || ''
      return u.searchParams.get('v') || ''
    }
  } catch {
    return ''
  }
  return ''
}

async function lookupYouTubeUrl(urlStr) {
  const videoId = extractYouTubeId(urlStr)
  if (!videoId) return []
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(urlStr)}&format=json`
    const res = await fetchWithTimeout(oembedUrl, 5000)
    if (!res.ok) return []
    const data = await res.json()
    const thumb = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`
    return [
      {
        id: `yt-${videoId}`,
        source: 'YouTube',
        title: data.title || '',
        author: data.author_name || '',
        description: data.author_name ? `Video từ kênh ${data.author_name} (${urlStr})` : urlStr,
        year: '',
        recordedAt: '',
        suggestedCategory: inferCategoryHint(data.title || '', ''),
        seriesName: '',
        imageUrl: data.thumbnail_url || thumb,
        tags: [],
      },
    ]
  } catch {
    return []
  }
}

async function searchWikipedia(query, lang = 'vi') {
  try {
    const url =
      `https://${lang}.wikipedia.org/w/api.php?action=query` +
      `&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=4` +
      `&prop=pageimages|extracts|description&exintro=1&explaintext=1&exchars=420` +
      `&piprop=original|thumbnail&pithumbsize=900&format=json&origin=*`

    const res = await fetchWithTimeout(url, 5500)
    if (!res.ok) return []
    const data = await res.json()
    const pages = Object.values(data?.query?.pages || {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99),
    )

    return pages
      .filter((p) => p.title && (p.extract || p.description))
      .map((p) => {
        const desc = String(p.extract || p.description || '').trim()
        const yearMatch = desc.match(/\b(19\d{2}|20\d{2})\b/)
        const img = p.thumbnail?.source || p.original?.source || ''
        return {
          id: `wiki-${lang}-${p.pageid}`,
          source: lang === 'vi' ? 'Wikipedia (VI)' : 'Wikipedia (EN)',
          title: p.title,
          author: p.description || '',
          description: desc,
          year: yearMatch ? yearMatch[1] : '',
          recordedAt: yearMatch ? `${yearMatch[1]}-01-01T00:00:00.000Z` : '',
          suggestedCategory: inferCategoryHint(`${p.description || ''} ${desc}`, ''),
          seriesName: '',
          imageUrl: img,
          tags: [],
        }
      })
  } catch {
    return []
  }
}

async function searchTvMaze(query) {
  try {
    const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`
    const res = await fetchWithTimeout(url, 5000)
    if (!res.ok) return []
    const items = await res.json()
    if (!Array.isArray(items)) return []

    return items.slice(0, 3).map(({ show }) => {
      const genres = Array.isArray(show.genres) ? show.genres : []
      const summary = stripHtml(show.summary)
      const premiered = show.premiered || ''
      const year = premiered.slice(0, 4)
      const network = show.network?.name || show.webChannel?.name || ''
      const isVariety =
        /variety|game show|reality/i.test(show.type || '') ||
        genres.some((g) => /variety|reality|game/i.test(g))

      return {
        id: `tvmaze-${show.id}`,
        source: 'TVMaze',
        title: show.name || '',
        author: network,
        description: summary,
        year,
        recordedAt: premiered ? `${premiered}T00:00:00.000Z` : '',
        suggestedCategory: isVariety ? 'reality' : 'movie',
        seriesName: show.name || '',
        imageUrl: show.image?.original || show.image?.medium || '',
        tags: genres.slice(0, 3),
      }
    })
  } catch {
    return []
  }
}

async function searchItunes(query, type = 'video') {
  try {
    const media = type === 'collection' ? 'music' : 'all'
    const entity = type === 'collection' ? 'musicArtist,album' : 'movie,musicVideo,tvSeason'
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=${media}&entity=${entity}&limit=4`
    const res = await fetchWithTimeout(url, 5000)
    if (!res.ok) return []
    const data = await res.json()
    const list = Array.isArray(data?.results) ? data.results : []

    return list
      .filter((r) => r.trackName || r.collectionName || r.artistName)
      .map((r, idx) => {
        const title = r.trackName || r.collectionName || r.artistName || ''
        const rawImg = r.artworkUrl100 || ''
        const hdImg = rawImg ? rawImg.replace(/100x100bb/i, '800x800bb') : ''
        const releaseDate = r.releaseDate || ''
        const year = releaseDate.slice(0, 4)
        const cat =
          r.kind === 'music-video'
            ? 'mv'
            : r.kind === 'feature-movie'
              ? 'movie'
              : r.wrapperType === 'collection'
                ? 'movie'
                : ''
        return {
          id: `itunes-${r.trackId || r.collectionId || r.artistId || idx}`,
          source: 'iTunes',
          title,
          author: r.artistName || '',
          description: r.longDescription || r.shortDescription || r.primaryGenreName || '',
          year,
          recordedAt: releaseDate,
          suggestedCategory: cat,
          seriesName: r.kind === 'tv-episode' ? r.collectionName || '' : '',
          imageUrl: hdImg,
          tags: r.primaryGenreName ? [r.primaryGenreName] : [],
        }
      })
  } catch {
    return []
  }
}

/**
 * Queries multiple free, zero-API-key metadata sources in parallel (Wikipedia VI/EN, TVMaze, iTunes, YouTube).
 */
export async function lookupOnlineMetadata(rawQuery, { type = 'video' } = {}) {
  const trimmed = String(rawQuery || '').trim()
  if (!trimmed) return { query: '', results: [] }

  // Direct YouTube URL support
  if (/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)) {
    const yt = await lookupYouTubeUrl(trimmed)
    return { query: trimmed, results: yt }
  }

  const cleaned = cleanLookupQuery(trimmed)
  if (!cleaned) return { query: trimmed, results: [] }

  const [wikiVi, wikiEn, tvMaze, itunes] = await Promise.all([
    searchWikipedia(cleaned, 'vi'),
    searchWikipedia(cleaned, 'en'),
    type === 'video' || type === 'series' ? searchTvMaze(cleaned) : Promise.resolve([]),
    searchItunes(cleaned, type),
  ])

  const combined = [...wikiVi, ...tvMaze, ...itunes, ...wikiEn]
  // Deduplicate by normalized (source + title) and prioritize entries with both image & description
  const seen = new Set()
  const unique = []
  for (const item of combined) {
    if (!item.title) continue
    const key = `${item.source}:${item.title.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }

  unique.sort((a, b) => {
    const score = (x) =>
      (x.imageUrl ? 4 : 0) +
      (x.description && x.description.length > 40 ? 3 : 0) +
      (x.source === 'Wikipedia (VI)' ? 2 : 0)
    return score(b) - score(a)
  })

  return {
    query: cleaned,
    results: unique.slice(0, 12),
  }
}

/**
 * Downloads a remote image URL into destDir and returns the saved filename.
 * Keeps cover images 100% local & offline-safe while bypassing browser CORS restrictions.
 */
export async function downloadRemoteImage(imageUrl, destDir, filePrefix = 'cover') {
  let parsed
  try {
    parsed = new URL(String(imageUrl || '').trim())
  } catch {
    throw new Error('Đường dẫn ảnh không hợp lệ')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ liên kết ảnh http:// hoặc https://')
  }
  const host = parsed.hostname.toLowerCase()
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    throw new Error('Không hỗ trợ tải ảnh từ địa chỉ nội bộ')
  }

  const res = await fetchWithTimeout(parsed.toString(), 9000, {
    Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8',
  })
  if (!res.ok) {
    throw new Error(`Không tải được ảnh từ liên kết (HTTP ${res.status})`)
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase()
  let ext = '.jpg'
  if (ct.includes('png')) ext = '.png'
  else if (ct.includes('webp')) ext = '.webp'
  else if (ct.includes('gif')) ext = '.gif'
  else if (ct.includes('jpeg') || ct.includes('jpg')) ext = '.jpg'
  else {
    const urlExt = path.extname(parsed.pathname).toLowerCase()
    if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(urlExt)) {
      ext = urlExt === '.jpeg' ? '.jpg' : urlExt
    } else if (!ct.startsWith('image/')) {
      throw new Error('Liên kết không trỏ tới tệp hình ảnh hợp lệ')
    }
  }

  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length === 0) throw new Error('Tệp ảnh rỗng')
  if (buf.length > 10 * 1024 * 1024) throw new Error('Ảnh quá lớn (tối đa 10 MB)')

  const fileName = `${filePrefix}-${crypto.randomUUID().slice(0, 8)}${ext}`
  await fsp.writeFile(path.join(destDir, fileName), buf)
  return fileName
}
