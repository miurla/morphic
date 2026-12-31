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

const sentence = 'Совы охотятся ночью и хорошо слышат мелких животных'

// Covers А-я only, which windows-1251 keeps in Unicode order from 0xC0.
const windows1251 = (text: string) =>
  Buffer.from(
    text.replace(/[А-я]/g, char =>
      String.fromCharCode(char.charCodeAt(0) - 0x410 + 0xc0)
    ),
    'latin1'
  )

it.each([
  ['header', 'text/html; charset=windows-1251', ''],
  ['meta charset', 'text/html', '<meta charset="windows-1251">']
])(
  'decodes a crawled windows-1251 page declared by its %s',
  async (_, contentType, head) => {
    const server = createServer((request, response) => {
      if (request.url === '/page') {
        response.setHeader('Content-Type', contentType)
        // Repeated because the crawler drops pages with too little text.
        response.end(
          windows1251(
            `<html><head>${head}</head><body><p>${`${sentence}. `.repeat(10)}</p></body></html>`
          )
        )
        return
      }
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          query: 'совы',
          results: [
            { title: 'Совы', url: `http://${request.headers.host}/page` }
          ]
        })
      )
    })
    server.listen(0, '127.0.0.1')
    try {
      await once(server, 'listening')
      const { port } = server.address() as AddressInfo
      vi.stubEnv('SEARXNG_API_URL', `http://127.0.0.1:${port}`)
      vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
      vi.stubEnv('FETCH_ALLOW_PRIVATE_NETWORK', 'true')
      const response = await POST(
        new Request('http://localhost/api/advanced-search', {
          method: 'POST',
          body: JSON.stringify({
            query: 'совы',
            maxResults: 3,
            searchDepth: 'advanced'
          })
        })
      )
      const { results } = await response.json()

      expect(results).toHaveLength(1)
      expect(results[0].content).toContain(sentence)
    } finally {
      vi.unstubAllEnvs()
      server.closeAllConnections()
      server.close()
    }
  }
)
