import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const cache = vi.hoisted(() => new Map<string, string>())

vi.mock('redis', () => ({
  createClient: () => ({
    connect: async () => {},
    get: async (key: string) => cache.get(key) ?? null,
    set: async (key: string, value: string) => void cache.set(key, value)
  })
}))

import { POST } from '../route'

let searxng: Server
let upstreamRequests: number

/** Hosts of the results returned for a search with these parameters. */
async function search(params: object): Promise<string[]> {
  const response = await POST(
    new Request('http://localhost/api/advanced-search', {
      method: 'POST',
      body: JSON.stringify({
        query: 'owls',
        maxResults: 5,
        searchDepth: 'basic',
        ...params
      })
    })
  )
  const { results } = await response.json()
  return results.map((result: { url: string }) => new URL(result.url).hostname)
}

describe('advanced search cache key', () => {
  beforeEach(async () => {
    cache.clear()
    upstreamRequests = 0
    searxng = createServer((_request, response) => {
      upstreamRequests++
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          query: 'owls',
          results: [
            { url: 'https://example.com/a' },
            { url: 'https://other.net/b' }
          ]
        })
      )
    })
    searxng.listen(0, '127.0.0.1')
    await once(searxng, 'listening')
    const { port } = searxng.address() as AddressInfo
    vi.stubEnv('SEARXNG_API_URL', `http://127.0.0.1:${port}`)
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    searxng.closeAllConnections()
    searxng.close()
  })

  it.each([
    ['nested in an array', [['example.com']]],
    ['joined in one entry', ['example.com,example.org']]
  ])(
    'does not serve a filtered search the results of ignored domains %s',
    async (_, ignored) => {
      const domains = ignored.flat().flatMap(entry => entry.split(','))

      expect(await search({ includeDomains: ignored })).toHaveLength(2)
      expect(await search({ includeDomains: domains })).toEqual(['example.com'])

      expect(await search({ query: 'mice', excludeDomains: ignored })).toEqual([
        'example.com',
        'other.net'
      ])
      expect(await search({ query: 'mice', excludeDomains: domains })).toEqual([
        'other.net'
      ])
    }
  )

  it('keeps the parameters apart when the query contains the separator', async () => {
    await search({ query: 'owls:5', maxResults: 5 })
    await search({ query: 'owls', maxResults: '5:5' })

    expect(upstreamRequests).toBe(2)
  })

  it('reuses the results of an equivalent search', async () => {
    await search({ includeDomains: ['example.com'] })

    expect(await search({ includeDomains: ['https://Example.com/'] })).toEqual([
      'example.com'
    ])
    expect(upstreamRequests).toBe(1)
  })
})
