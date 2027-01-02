function stripClosingHeadingHashes(title: string) {
  let end = title.length
  while (end > 0 && (title[end - 1] === ' ' || title[end - 1] === '\t')) end--
  const hashEnd = end
  while (end > 0 && title[end - 1] === '#') end--
  if (end === hashEnd) return title
  if (end === 0) return ''
  if (title[end - 1] === ' ' || title[end - 1] === '\t') {
    while (end > 0 && (title[end - 1] === ' ' || title[end - 1] === '\t')) end--
    return title.slice(0, end)
  }
  return title
}

// Underscores inside a word and asterisks between spaces or digits are text,
// as in snake_case, 2 * 3 or 1920*1080.
function stripEmphasisMarkers(text: string) {
  return text.replace(/\*+|_+/g, (run, offset: number) => {
    const around = [text[offset - 1] ?? '', text[offset + run.length] ?? '']
    const isText =
      run[0] === '_'
        ? around.every(char => /[\p{L}\p{N}]/u.test(char))
        : around.every(char => /[ \t]/.test(char)) ||
          around.every(char => /\d/.test(char))
    return isText ? run : ''
  })
}

export function stripMarkdownText(value: string) {
  // Only strip hashes that delimit a heading, not C# or issue #42.
  const text = value
    .replace(/```[\s\S]*?```/g, match =>
      match.replace(/```[^\n]*\n?|\n?```/g, ' ')
    )
    .replace(/`([^`]+)`/g, '$1')
    // Emphasis markers next to a link go with it, as in _Result_[1](url).
    .replace(/[*_]{0,3}!\[([^\]]*)\]\([^)]+\)[*_]{0,3}/g, '$1')
    .replace(/[*_]{0,3}\[([^\]]+)\]\([^)]+\)[*_]{0,3}/g, '$1')
    .replace(/^(?:[ \t]*(?:>[ \t]?|(?:[-*+]|\d+\.)[ \t]+))+/gm, '')
    .replace(/^(?:\*[ \t]*){3,}$/gm, '') // thematic break, as in *** *** ***
    .replace(/^ {0,3}#{1,6}(?=[ \t]|$)(.*)$/gm, (_, title: string) =>
      stripClosingHeadingHashes(title)
    )
    .replace(/~{2,}|`/g, '')

  return stripEmphasisMarkers(text).replace(/\s+/g, ' ').trim()
}

export function formatNoteTitle(value: string) {
  return stripMarkdownText(value) || value.trim()
}
