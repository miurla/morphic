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

  it('decodes common entities once', () => {
    expect(
      htmlToText('R&amp;D&nbsp;&lt;div&gt; &quot;x&quot; it&#x27;s &amp;lt;')
    ).toBe('R&D <div> "x" it\'s &lt;')
  })
})
