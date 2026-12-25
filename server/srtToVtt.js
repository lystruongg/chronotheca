/**
 * Converts SubRip (.srt) subtitle content into WebVTT (.vtt) format.
 * If the input is already WebVTT, normalizes line endings and returns it.
 */
export function srtToVtt(input) {
  const normalized = String(input || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()

  if (!normalized) {
    return 'WEBVTT\n\n'
  }

  if (normalized.startsWith('WEBVTT')) {
    return `${normalized}\n`
  }

  const lines = normalized.split('\n')
  const output = ['WEBVTT', '']

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    // Convert SRT timestamp commas to WebVTT dots: 00:01:23,456 --> 00:01:25,789
    if (/^\d{1,2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2},\d{3}/.test(line)) {
      output.push(line.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'))
    } else {
      output.push(line)
    }
  }

  return `${output.join('\n')}\n`
}
