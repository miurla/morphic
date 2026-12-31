import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ContextDevSearchProvider } from '../context-dev'
import { createSearchProvider } from '../index'

describe('ContextDevSearchProvider', () => {
  const originalEnv = process.env
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.restoreAllMocks()
    process.env = { ...originalEnv, CONTEXT_DEV_API_KEY: 'test-context-key' }
  })

  afterEach(() => {
    process.env = originalEnv
    global.fetch = originalFetch
  })

  it('creates ContextDevSearchProvider for context-dev type', () => {
    expect(createSearchProvider('context-dev')).toBeInstanceOf(
      ContextDevSearchProvider
    )
  })

  it('throws when CONTEXT_DEV_API_KEY is missing', async () => {
    delete process.env.CONTEXT_DEV_API_KEY
    const provider = new ContextDevSearchProvider()
    await expect(provider.search('test query')).rejects.toThrow(
      'CONTEXT_DEV_API_KEY is not set'
    )
  })

  it('sends expected request and maps Context.dev results', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              url: 'https://example.com/one',
              title: 'Example One',
              description: 'First description'
            },
            {
              url: 'https://example.com/two',
              description: ''
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )
    global.fetch = fetchMock as unknown as typeof fetch

    const provider = new ContextDevSearchProvider()
    const res = await provider.search(
      'morphic search',
      5,
      'basic',
      ['https://example.com'],
      ['spam.com']
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.context.dev/v1/search')
    expect((init as RequestInit).headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-context-key'
    })
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      query: 'morphic search',
      limit: 5,
      index: {
        id: 'web',
        includeDomains: ['example.com'],
        excludeDomains: ['spam.com']
      }
    })
    expect(res).toEqual({
      results: [
        {
          title: 'Example One',
          url: 'https://example.com/one',
          content: 'First description'
        }
      ],
      query: 'morphic search',
      images: [],
      number_of_results: 1
    })
  })

  it('throws an HTTP error with status on non-ok response', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' })
      ) as unknown as typeof fetch

    const provider = new ContextDevSearchProvider()
    await expect(provider.search('test')).rejects.toMatchObject({
      status: 401
    })
  })
})
