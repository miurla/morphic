import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  getToolFailureMessage,
  ToolFailureError
} from '@/lib/errors/tool-error'

import { BraveSearchProvider } from '../brave'
import { FirecrawlSearchProvider } from '../firecrawl'
import { classifyRecoverableSearchError } from '../recoverable-error'
import { SearXNGSearchProvider } from '../searxng'
import { TavilySearchProvider } from '../tavily'

// A response whose headers arrive and whose body never does. Like the real
// fetch, the body read is rejected only if the request carried a signal.
function stalledFetch() {
  return vi.fn(async (_input: unknown, init?: RequestInit) => {
    const signal = init?.signal
    return new Response(
      new ReadableStream({
        start(controller) {
          signal?.addEventListener('abort', () =>
            controller.error(signal.reason)
          )
        }
      })
    )
  })
}

describe('search provider timeouts', () => {
  beforeEach(() => {
    vi.stubEnv('TAVILY_API_KEY', 'test-key')
    vi.stubEnv('BRAVE_SEARCH_API_KEY', 'test-key')
    vi.stubEnv('FIRECRAWL_API_KEY', 'test-key')
    vi.stubEnv('SEARXNG_API_URL', 'http://searxng.test')
    vi.stubGlobal('fetch', stalledFetch())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // AbortSignal.timeout ignores fake timers, so shorten the real deadline.
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(10))
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ['Tavily', () => new TavilySearchProvider(), 30000],
    ['Brave', () => new BraveSearchProvider(), 30000],
    ['SearXNG', () => new SearXNGSearchProvider(), 30000],
    ['Firecrawl', () => new FirecrawlSearchProvider(), 60000]
  ])(
    'gives up on a stalled %s search',
    async (_name, createProvider, deadline) => {
      const error = await createProvider()
        .search('query', 5, 'basic', [], [])
        .catch(error => error)

      expect(AbortSignal.timeout).toHaveBeenCalledWith(deadline)
      expect(error.name).toBe('TimeoutError')
      expect(classifyRecoverableSearchError(error)).toEqual({
        type: 'transport'
      })
      expect(getToolFailureMessage(new ToolFailureError('search', error))).toBe(
        'The search service took too long to respond.'
      )
    },
    1000
  )
})
