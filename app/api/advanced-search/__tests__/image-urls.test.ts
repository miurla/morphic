import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vitest'

import { POST } from '../route'

vi.mock('redis', () => ({
  createClient: () => ({
    connect: async () => {},
    get: async () => null,
    set: async () => {}
  })
}))

it('preserves the image host in an advanced SearXNG search', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify({
        query: 'owls',
        results: [
          { img_src: '//media.example/owl.jpg' },
          { img_src: '/image_proxy?i=owl' },
          { img_src: 'https://images.example/snowy.jpg' }
        ]
      })
    )
  })
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const instance = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    vi.stubEnv('SEARXNG_API_URL', instance)
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    const response = await POST(
      new Request('http://localhost/api/advanced-search', {
        method: 'POST',
        body: JSON.stringify({
          query: 'owls',
          maxResults: 3,
          searchDepth: 'advanced'
        })
      })
    )
    expect(response.status).toBe(200)
    expect((await response.json()).images).toEqual([
      'http://media.example/owl.jpg',
      `${instance}/image_proxy?i=owl`,
      'https://images.example/snowy.jpg'
    ])
  } finally {
    vi.unstubAllEnvs()
    server.closeAllConnections()
    server.close()
  }
})
