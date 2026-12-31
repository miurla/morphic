import { findMetaCharset, parseCharset } from '@/lib/utils/html-to-text'

// How far into a page the HTML standard looks for a declaration.
const META_PRESCAN_BYTES = 1024

function createDecoder(label: string | undefined): TextDecoder | null {
  if (!label) return null
  try {
    return new TextDecoder(label)
  } catch {
    // Not a charset the platform knows, so it says nothing about the body.
    return null
  }
}

function sniffByteOrderMark(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return 'utf-8'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
}

function metaDecoder(bytes: Uint8Array): TextDecoder | null {
  const head = new TextDecoder('windows-1252').decode(
    bytes.subarray(0, META_PRESCAN_BYTES)
  )
  const decoder = createDecoder(findMetaCharset(head))
  // A tag that was readable byte by byte is not in UTF-16, whatever it says.
  return decoder?.encoding.startsWith('utf-16') ? null : decoder
}

/**
 * Reads a body in the charset it declares, in the order browsers use: byte
 * order mark, Content-Type header, then `<meta>` for HTML. `response.text()`
 * always decodes as UTF-8, which is only the fallback here.
 */
export async function readResponseText(
  response: Response,
  { html }: { html: boolean }
): Promise<string> {
  const bytes = new Uint8Array(await response.arrayBuffer())
  const decoder =
    createDecoder(sniffByteOrderMark(bytes)) ??
    createDecoder(parseCharset(response.headers.get('content-type') ?? '')) ??
    (html ? metaDecoder(bytes) : null) ??
    new TextDecoder()

  return decoder.decode(bytes)
}
