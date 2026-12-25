export const DEFAULT_CATEGORIES = [
  { id: 'mv', name: 'Music Video', shortLabel: 'MV', color: '#e48ea6', sortOrder: 10 },
  { id: 'teaser', name: 'Teaser / Trailer', shortLabel: 'Teaser', color: '#f2a694', sortOrder: 20 },
  { id: 'reality', name: 'Show thực tế', shortLabel: 'Show', color: '#b899e8', sortOrder: 30 },
  { id: 'gameshow', name: 'Gameshow', shortLabel: 'Gameshow', color: '#e8b679', sortOrder: 40 },
  { id: 'stage', name: 'Sân khấu / Live', shortLabel: 'Live', color: '#86b6f6', sortOrder: 50 },
  { id: 'film', name: 'Phim', shortLabel: 'Phim', color: '#7ac7b4', sortOrder: 60 },
  { id: 'magazine', name: 'Tạp chí', shortLabel: 'Tạp chí', color: '#d98cb3', sortOrder: 70 },
  { id: 'other', name: 'Khác', shortLabel: 'Khác', color: '#9e8c96', sortOrder: 99 },
]

function normalizeForMatch(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
}

/**
 * Infers the most likely video Category ID from filename and parent directory names.
 * Note: Teaser/Trailer is checked before MV so "Official MV Teaser" maps to 'teaser'.
 */
export function inferCategoryFromPath(filename, folderSegments = []) {
  const joined = normalizeForMatch([filename, ...folderSegments].join(' / '))

  if (/\b(teaser|trailer|preview|highlight[\s_-]*medley|spoiler)\b/.test(joined)) {
    return 'teaser'
  }
  if (/(^|[\s[(_/-])(mv|m\/v|m_v|music[\s_-]*video|official[\s_-]*video)([\s\])_.-]|$)/.test(joined)) {
    return 'mv'
  }
  if (
    /\b(gameshow|game[\s_-]*show|variety|running[\s_-]*man|knowing[\s_-]*bros|weekly[\s_-]*idol|amazing[\s_-]*saturday|idol[\s_-]*room)\b/.test(
      joined,
    )
  ) {
    return 'gameshow'
  }
  if (
    /\b(magazine|tap[\s_-]*chi|vogue|elle|bazaar|harper|cosmopolitan|marie[\s_-]*claire|allure|photoshoot|pictorial|behind[\s_-]*the[\s_-]*scenes|making[\s_-]*film|interview|phong[\s_-]*van)\b/.test(
      joined,
    )
  ) {
    return 'magazine'
  }
  if (
    /\b(fancam|stage|live|concert|showcase|performance|tour|encore|inkigayo|music[\s_-]*bank|music[\s_-]*core|m[\s_-]*countdown)\b/.test(
      joined,
    )
  ) {
    return 'stage'
  }
  if (/\b(movie|drama|film|phim|cinema|webdrama|short[\s_-]*film)\b/.test(joined)) {
    return 'film'
  }
  if (
    /\b(reality|show[\s_-]*thuc[\s_-]*te|thuc[\s_-]*te|tamtam|episode|ep\.?\s*\d+|tap\s*\d+|vlog)\b/.test(
      joined,
    )
  ) {
    return 'reality'
  }
  return 'other'
}

/**
 * Attempts to extract a clean series/show name from episodic filenames like
 * "Soshi TamTam - Ep 03.mp4" or "Channel Girls Generation Tập 2.mp4".
 */
export function inferSeriesFromFilename(filename, categoryId) {
  if (!['reality', 'gameshow', 'film'].includes(categoryId)) return ''
  const withoutExt = String(filename || '').replace(/\.[^.]+$/, '')
  const match = withoutExt.match(
    /^(.+?)[\s_-]+(?:ep\.?|episode|tap|tập|e|part|p\.?)\s*\d+/i,
  )
  if (!match) return ''
  const cleaned = match[1]
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length >= 2 && cleaned.length <= 80 ? cleaned : ''
}
