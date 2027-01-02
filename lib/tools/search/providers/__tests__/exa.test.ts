import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const searchAndContents = vi.hoisted(() => vi.fn())

vi.mock('exa-js', () => ({
  default: class {
    searchAndContents = searchAndContents
  }
}))

import { ExaSearchProvider } from '../exa'

describe('ExaSearchProvider', () => {
  beforeEach(() => {
    vi.stubEnv('EXA_API_KEY', 'test-key')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    searchAndContents.mockReset()
  })

  it('returns the highlights as the result content', async () => {
    searchAndContents.mockResolvedValue({
      results: [
        {
          title: 'A',
          url: 'https://a.test',
          highlights: ['first excerpt', 'second excerpt'],
          highlightScores: [0.9, 0.7]
        },
        { title: 'B', url: 'https://b.test', highlights: [] }
      ]
    })

    const { results } = await new ExaSearchProvider().search('a test query')

    expect(results).toEqual([
      {
        title: 'A',
        url: 'https://a.test',
        content: 'first excerpt\nsecond excerpt'
      },
      { title: 'B', url: 'https://b.test', content: '' }
    ])
  })
})
