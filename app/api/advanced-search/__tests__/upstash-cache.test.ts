import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { POST } from '../route'

const servers: Server[] = []

/** Starts a JSON server that answers with what `respond` returns. */
async function serve(
  respond: (body: string, path: string) => unknown
): Promise<string> {
  const server = createServer(async (request, response) => {
    const body = await text(request)
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify(respond(body, request.url ?? '/')))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  servers.push(server)
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** Starts a server with the Upstash REST responses for GET and SET. */
function serveUpstash(): Promise<string> {
  const store = new Map<string, string>()
  const run = ([command, key, value]: string[]) => {
    if (command.toLowerCase() === 'set') {
      store.set(key, value)
      return { result: 'OK' }
    }
    const stored = store.get(key)
    return { result: stored ? Buffer.from(stored).toString('base64') : null }
  }
  return serve((body, path) => {
    const payload = JSON.parse(body)
    return path.endsWith('/pipeline') ? payload.map(run) : run(payload)
  })
}

const search = async () => {
  const response = await POST(
    new Request('http://localhost/api/advanced-search', {
      method: 'POST',
      body: JSON.stringify({
        query: 'owls',
        maxResults: 5,
        searchDepth: 'basic'
      })
    })
  )
  return response.json()
}

describe('advanced search cache on Upstash', () => {
  let upstreamRequests: number

  beforeEach(async () => {
    upstreamRequests = 0
    const searxngUrl = await serve(() => {
      upstreamRequests++
      return { query: 'owls', results: [{ url: 'https://example.com/a' }] }
    })
    vi.stubEnv('SEARXNG_API_URL', searxngUrl)
    vi.stubEnv('UPSTASH_REDIS_REST_URL', await serveUpstash())
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-token')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    for (const server of servers.splice(0)) {
      server.closeAllConnections()
      server.close()
    }
  })

  it('serves a repeated search from the cache', async () => {
    const first = await search()

    expect(await search()).toEqual(first)
    expect(first.results).toHaveLength(1)
    expect(upstreamRequests).toBe(1)
  })
})
