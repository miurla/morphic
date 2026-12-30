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

export function stripMarkdownText(value: string) {
  // Only strip hashes that delimit a heading, not C# or issue #42.
  return value
    .replace(/```[\s\S]*?```/g, match =>
      match.replace(/```[^\n]*\n?|\n?```/g, ' ')
    )
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^ {0,3}#{1,6}(?=[ \t]|$)(.*)$/gm, (_, title: string) =>
      stripClosingHeadingHashes(title)
    )
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/[*_~`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function formatNoteTitle(value: string) {
  return stripMarkdownText(value) || value.trim()
}
