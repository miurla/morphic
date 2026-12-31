import { describe, expect, it } from 'vitest'

import { htmlToText } from '@/lib/utils/html-to-text'

describe('htmlToText', () => {
  it.each(['script', 'style', 'noscript', 'svg', 'template', 'nav'])(
    'drops %s elements',
    name => {
      expect(
        htmlToText(`<p>Before</p><${name} class="x">gone</${name}><p>After</p>`)
      ).toBe('Before After')
    }
  )

  it('drops comments, including ones that contain markup', () => {
    expect(htmlToText('A<!-- <p>hidden</p> --> B')).toBe('A B')
  })

  it('keeps asides and footers', () => {
    expect(
      htmlToText('<aside>From $10</aside><footer>1. Excludes tax</footer>')
    ).toBe('From $10 1. Excludes tax')
  })

  it('keeps content after an unclosed nav', () => {
    expect(
      htmlToText('<nav>Menu<main>Body</main><nav>Footer links</nav>')
    ).toBe('Menu Body')
  })

  it('does not mistake a custom element for nav', () => {
    expect(htmlToText('<nav-layout>Body</nav-layout>')).toBe('Body')
  })

  it('keeps image alt text and drops images without any', () => {
    expect(
      htmlToText(
        `<img src="a.png" alt="It's a chart"><img src="b.png"><img src="c.png" alt="">`
      )
    ).toBe("[IMAGE: It's a chart]")
  })

  it('shortens long image alt text', () => {
    expect(htmlToText(`<img alt="${'a'.repeat(200)}">`)).toBe(
      `[IMAGE: ${'a'.repeat(80)}...]`
    )
  })

  it('keeps decoded image alt text well formed at the cut', () => {
    const prefix = 'a'.repeat(79)
    expect(htmlToText(`<img alt="${prefix}&#x1f680;">`)).toBe(
      `[IMAGE: ${prefix}...]`
    )
  })

  it('decodes common entities once', () => {
    expect(
      htmlToText('R&amp;D&nbsp;&lt;div&gt; &quot;x&quot; it&#x27;s &amp;lt;')
    ).toBe('R&D <div> "x" it\'s &lt;')
  })

  it('decodes numeric references and typographic entities', () => {
    expect(
      htmlToText('don&#8217;t &#x201C;quote&#X201d; &#128512; &#233;')
    ).toBe('don\u2019t \u201Cquote\u201D \u{1F600} \u00E9')
    expect(htmlToText('a &mdash; b&hellip; &ldquo;c&rdquo; &euro;5')).toBe(
      'a \u2014 b\u2026 \u201Cc\u201D \u20AC5'
    )
    expect(htmlToText('&amp;#8217;')).toBe('&#8217;')
  })

  it('reads numeric references the way browsers do', () => {
    // The semicolon is optional.
    expect(htmlToText('don&#8217t &#x2014 ok')).toBe('don\u2019t \u2014 ok')
    // Windows-1252 punctuation written as a code point.
    expect(htmlToText('it&#146;s &#x96;')).toBe('it\u2019s \u2013')
    expect(htmlToText('&#0;|&#xD800;|&#x110000;')).toBe('\uFFFD|\uFFFD|\uFFFD')
  })

  it('leaves unknown entities as written', () => {
    expect(htmlToText('&bogus; &constructor; AT&T; &#; &#x;')).toBe(
      '&bogus; &constructor; AT&T; &#; &#x;'
    )
  })

  it('drops nested elements of the same name as a whole', () => {
    expect(
      htmlToText('<nav>Docs<nav>Overview</nav>Support</nav><main>Body</main>')
    ).toBe('Body')
  })

  it('keeps the text of a declarative shadow root', () => {
    expect(
      htmlToText(
        '<template shadowrootmode="open"><h2>Pro</h2><template>x</template><p>$25</p></template>'
      )
    ).toBe('Pro $25')
  })

  it('does not treat a self-closing svg as open', () => {
    expect(htmlToText('<svg/>Body<svg><title>x</title></svg>')).toBe('Body')
  })

  it('reads the real alt attribute from quoted values', () => {
    expect(
      htmlToText(
        `<img alt="Rate > 10%"><img title='Chart alt="Draft"' alt="Final">`
      )
    ).toBe('[IMAGE: Rate > 10%] [IMAGE: Final]')
  })

  it('keeps brackets that do not open a tag', () => {
    expect(htmlToText('<!doctype html><p>1 < 2</p>')).toBe('1 < 2')
  })

  it('accepts tag names that match object properties', () => {
    expect(htmlToText('<constructor>A</constructor></__proto__>B')).toBe('A B')
  })

  it('honours self-closing elements in XHTML only', () => {
    const page = '<script src="a.js" />Lead<script>x</script><nav />Body'
    expect(htmlToText(page, { xhtml: true })).toBe('Lead Body')
    expect(htmlToText(page)).toBe('Body')
  })

  it('keeps the page after a script without an end tag', () => {
    expect(htmlToText('<script src="a.js" /><p>Body</p>')).toBe('Body')
  })

  it.each(['textarea', 'title'])('reads tags inside %s as text', name => {
    expect(
      htmlToText(
        `<${name}>Use <script> &amp; go</${name}>Body<script>x</script>`
      )
    ).toBe('Use <script> & go Body')
  })

  it('drops scripts after an svg that is never closed', () => {
    expect(htmlToText('<svg><p>Body</p><script>bad()</script>')).toBe('Body')
  })

  it('does not split words at comments', () => {
    expect(htmlToText('$<!-- -->25')).toBe('$25')
  })

  it.each([
    '<nav ',
    '<nav>',
    '<!--',
    '<img ',
    '<script>',
    '<textarea>',
    '<svg><style>',
    '<a b="',
    `<a b='x"`,
    '</',
    '<!',
    '<',
    '<nav></svg>'
  ])('stays fast on repeated malformed %s', fragment => {
    const html = fragment.repeat(200_000)
    const start = performance.now()
    htmlToText(html)
    // Linear work takes well under a second; quadratic work takes minutes.
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})
