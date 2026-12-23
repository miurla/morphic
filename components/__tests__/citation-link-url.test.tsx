import { render, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { MarkdownMessage } from '@/components/message'

describe('citation link URLs', () => {
  it.each([
    [
      'https://en.wikipedia.org/wiki/Caf%C3%A9',
      'https://en.wikipedia.org/wiki/Caf%C3%A9'
    ],
    [
      'https://en.wikipedia.org/wiki/Café',
      'https://en.wikipedia.org/wiki/Caf%C3%A9'
    ],
    [
      'https://example.com/s?q=a%20b&r=%2F',
      'https://example.com/s?q=a%20b&r=%2F'
    ],
    // A Latin-1 escape is not valid UTF-8, so `decodeURI` would throw on it
    ['https://example.com/caf%E9', 'https://example.com/caf%E9'],
    ['https://example.com/100%', 'https://example.com/100%25']
  ])('links %s without re-encoding it', async (url, expected) => {
    const { container } = render(
      <MarkdownMessage
        message="Fact [1](#S1)"
        citationMaps={{ S1: { 1: { url, title: 'Title', content: '' } } }}
      />
    )

    const link = await waitFor(() => {
      const anchor = container.querySelector('a')
      expect(anchor).not.toBeNull()
      return anchor!
    })

    expect(link.getAttribute('href')).toBe(expected)
    // The source preview is attached only when the link is matched back
    expect(link.getAttribute('aria-haspopup')).toBe('dialog')
  })
})
