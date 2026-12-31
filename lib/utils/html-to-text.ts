import { sliceWithoutSplittingSurrogatePair } from '@/lib/streaming/helpers/slice-without-splitting-surrogate-pair'

const IMAGE_ALT_CHARACTER_LIMIT = 80

// Elements that never carry page content a reader would quote. Asides and
// footers stay: pricing footnotes and spec tables are often placed there.
const DROPPED_ELEMENTS = new Set(['noscript', 'svg', 'template', 'nav'])

// The markup escapes plus the punctuation and symbols common in prose. Other
// named entities are left as written.
const NAMED_ENTITIES = new Map([
  ['nbsp', ' '],
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201C'],
  ['rdquo', '\u201D'],
  ['laquo', '\u00AB'],
  ['raquo', '\u00BB'],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['hellip', '\u2026'],
  ['bull', '\u2022'],
  ['middot', '\u00B7'],
  ['copy', '\u00A9'],
  ['reg', '\u00AE'],
  ['trade', '\u2122'],
  ['deg', '\u00B0'],
  ['times', '\u00D7'],
  ['cent', '\u00A2'],
  ['pound', '\u00A3'],
  ['yen', '\u00A5'],
  ['euro', '\u20AC']
])

function decodeCodePoint(code: number): string {
  // The same plain space as &nbsp;.
  if (code === 0xa0) return ' '

  // HTML reads this range as Windows-1252, where &#146; is an apostrophe.
  if (code >= 0x80 && code <= 0x9f) {
    return new TextDecoder('windows-1252').decode(Uint8Array.of(code))
  }

  const isValid =
    code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
  return isValid ? String.fromCodePoint(code) : '\uFFFD'
}

// One pass, so an escaped entity (&amp;lt;) is decoded once and not twice.
export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+);?|#x([\da-f]+);?|([a-z]+);)/gi,
    (entity, decimal?: string, hex?: string, name?: string) => {
      if (name) return NAMED_ENTITIES.get(name.toLowerCase()) ?? entity
      return decodeCodePoint(
        decimal ? parseInt(decimal, 10) : parseInt(hex ?? '', 16)
      )
    }
  )
}

function imageMarker(rawAlt: string | undefined): string {
  // Decoded before the cut, so the limit cannot split an entity.
  const alt = decodeEntities(rawAlt ?? '').trim()
  if (!alt) return ' '

  return alt.length > IMAGE_ALT_CHARACTER_LIMIT
    ? ` [IMAGE: ${sliceWithoutSplittingSurrogatePair(alt, IMAGE_ALT_CHARACTER_LIMIT)}...] `
    : ` [IMAGE: ${alt}] `
}

/**
 * `indexOf` that remembers a miss. The scan only moves forward, so a string not
 * found once is never found later, and looking again on every malformed tag
 * would make the scan quadratic.
 */
function createFinder(html: string) {
  const missing = new Set<string>()
  return (needle: string, from: number): number => {
    if (missing.has(needle)) return -1
    const index = html.indexOf(needle, from)
    if (index === -1) missing.add(needle)
    return index
  }
}

// Elements whose content is text up to their own end tag, not markup.
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title'])

type Find = ReturnType<typeof createFinder>

const isSpace = (char: string) => /\s/.test(char)

interface Tag {
  end: number
  selfClosing: boolean
  attributes: Map<string, string>
}

/**
 * Reads attributes from just after a tag name to the closing bracket, so that a
 * bracket or an `alt=` inside a quoted value is not taken for markup. Returns
 * null when the document ends inside the tag.
 */
function readTag(html: string, start: number, find: Find): Tag | null {
  const attributes = new Map<string, string>()
  let i = start

  while (i < html.length) {
    if (html[i] === '>') {
      return { end: i + 1, selfClosing: html[i - 1] === '/', attributes }
    }
    if (html[i] === '/' || isSpace(html[i])) {
      i++
      continue
    }

    const nameStart = i++
    while (i < html.length && !/[\s/>=]/.test(html[i])) i++
    const name = html.slice(nameStart, i).toLowerCase()

    while (i < html.length && isSpace(html[i])) i++
    let value = ''
    if (html[i] === '=') {
      i++
      while (i < html.length && isSpace(html[i])) i++
      const quote = html[i]
      const quoteEnd = quote === '"' || quote === "'" ? find(quote, i + 1) : -1
      if (quoteEnd !== -1) {
        value = html.slice(i + 1, quoteEnd)
        i = quoteEnd + 1
      } else {
        const valueStart = i
        while (i < html.length && !/[\s>]/.test(html[i])) i++
        value = html.slice(valueStart, i)
      }
    }
    if (!attributes.has(name)) attributes.set(name, value)
  }

  return null
}

/**
 * Reduces an HTML document to the plain text handed to the model.
 *
 * The page is untrusted and up to the fetch limit in size, so this is a single
 * forward scan whose cost stays linear however malformed the markup is.
 */
export function htmlToText(
  html: string,
  { xhtml = false }: { xhtml?: boolean } = {}
): string {
  const find = createFinder(html)
  const tagName = /<(\/?)([a-z][^\s/>]*)/iy
  // Raw text elements already known to have no end tag further on.
  const unterminated = new Set<string>()
  const output: string[] = []
  // Open dropped elements, innermost last. `position` is the output length to
  // return to when the element closes; one that never closes drops nothing.
  const open = new Map<string, { position: number; keep: boolean }[]>()
  for (const name of DROPPED_ELEMENTS) open.set(name, [])

  let i = 0
  while (i < html.length) {
    const bracket = find('<', i)
    if (bracket === -1) {
      output.push(decodeEntities(html.slice(i)))
      break
    }
    if (bracket > i) output.push(decodeEntities(html.slice(i, bracket)))

    if (html.startsWith('<!--', bracket)) {
      const end = find('-->', bracket + 2)
      i = end === -1 ? bracket + 4 : end + 3
      continue
    }

    tagName.lastIndex = bracket
    const match = tagName.exec(html)
    if (!match) {
      const next = html[bracket + 1]
      const end =
        next === '!' || next === '?' || next === '/'
          ? find('>', bracket + 1)
          : -1
      // Any other bracket is text, as in "a < b".
      if (end === -1) output.push('<')
      i = end === -1 ? bracket + 1 : end + 1
      continue
    }

    const closing = match[1] === '/'
    const name = match[2].toLowerCase()
    const tag = readTag(html, tagName.lastIndex, find)
    if (!tag) break
    i = tag.end

    if (closing) {
      const element = open.get(name)?.pop()
      if (element) {
        if (!element.keep) output.length = element.position
        // Whatever was left open inside went with it.
        for (const stack of open.values()) {
          while (
            stack.length &&
            stack[stack.length - 1].position > element.position
          )
            stack.pop()
        }
      }
      output.push(' ')
      continue
    }

    // HTML ignores the slash everywhere but in foreign content such as svg.
    const inSvg = !!open.get('svg')?.length
    const isEmpty = tag.selfClosing && (xhtml || inSvg || name === 'svg')

    if (
      RAW_TEXT_ELEMENTS.has(name) &&
      !isEmpty &&
      !unterminated.has(name) &&
      // The title of an svg is an ordinary element.
      !(inSvg && name === 'title')
    ) {
      const endTag = new RegExp(`</${name}(?=[\\s/>])`, 'gi')
      endTag.lastIndex = i
      const end = endTag.exec(html)
      if (end) {
        output.push(' ')
        if (name === 'textarea' || name === 'title') {
          output.push(decodeEntities(html.slice(i, end.index)))
        }
        i = end.index
        continue
      }
      // Without an end tag, reading on as markup keeps the rest of the page.
      unterminated.add(name)
    }

    if (DROPPED_ELEMENTS.has(name) && !isEmpty) {
      open.get(name)?.push({
        position: output.length,
        // A declarative shadow root is rendered, unlike any other template.
        keep: name === 'template' && tag.attributes.has('shadowrootmode')
      })
    }
    // Always one entry per tag, which keeps the positions above distinct.
    output.push(name === 'img' ? imageMarker(tag.attributes.get('alt')) : ' ')
  }

  return output.join('').replace(/\s+/g, ' ').trim()
}

export function parseCharset(contentType: string): string | undefined {
  return /(?:^|[\s;])charset\s*=\s*["']?([^\s;,"']+)/i.exec(contentType)?.[1]
}

/** The charset named by the first `<meta>` that declares one. */
export function findMetaCharset(html: string): string | undefined {
  const find = createFinder(html)
  const opening = /<!--|<meta(?=[\s/])/gi

  let match: RegExpExecArray | null
  while ((match = opening.exec(html))) {
    if (match[0] === '<!--') {
      const end = find('-->', match.index + 2)
      if (end === -1) return
      opening.lastIndex = end + 3
      continue
    }

    const tag = readTag(html, opening.lastIndex, find)
    if (!tag) return
    opening.lastIndex = tag.end

    const { attributes } = tag
    const isContentType =
      attributes.get('http-equiv')?.toLowerCase() === 'content-type'
    const charset =
      attributes.get('charset') ||
      (isContentType && parseCharset(attributes.get('content') ?? ''))
    if (charset) return charset
  }
}
