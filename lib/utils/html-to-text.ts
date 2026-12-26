const IMAGE_ALT_CHARACTER_LIMIT = 80

// Elements that never carry page content a reader would quote. Asides and
// footers stay: pricing footnotes and spec tables are often placed there.
const DROPPED_ELEMENTS = ['noscript', 'svg', 'template', 'nav']

// Matches an element only up to its own closing tag. Stopping at a second
// opening tag keeps an unclosed element from swallowing the content between it
// and the next one, and the lookahead leaves custom elements (<nav-bar>) alone.
const DROPPED_ELEMENT_PATTERNS = DROPPED_ELEMENTS.map(
  name =>
    new RegExp(
      `<${name}(?=[\\s>])[^>]*>(?:(?!<${name}[\\s>])[\\s\\S])*?</${name}\\s*>`,
      'gi'
    )
)

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  '#160': ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  '#x27': "'"
}

// One pass, so an escaped entity (&amp;lt;) is decoded once and not twice.
function decodeEntities(text: string): string {
  return text.replace(
    /&(nbsp|#160|amp|lt|gt|quot|apos|#39|#x27);/gi,
    (_, name: string) => ENTITIES[name.toLowerCase()]
  )
}

function imageMarker(tag: string): string {
  const match = tag.match(/\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
  // Decoded before the cut, so the limit cannot split an entity.
  const alt = decodeEntities(match?.[1] ?? match?.[2] ?? '').trim()
  if (!alt) return ' '

  const label =
    alt.length > IMAGE_ALT_CHARACTER_LIMIT
      ? alt.slice(0, IMAGE_ALT_CHARACTER_LIMIT) + '...'
      : alt
  // Escaped again because the tag stripping and decoding below still run.
  return ` [IMAGE: ${label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')}] `
}

/** Reduces an HTML document to the plain text handed to the model. */
export function htmlToText(html: string): string {
  let text = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')

  for (const pattern of DROPPED_ELEMENT_PATTERNS) {
    text = text.replace(pattern, ' ')
  }

  // Entities are decoded only once the tags are gone, so that escaped markup
  // in a code sample is kept as text.
  return decodeEntities(
    text.replace(/<img\s[^>]*>/gi, imageMarker).replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
}
