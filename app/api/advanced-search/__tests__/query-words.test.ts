import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { POST } from '../route'

vi.mock('redis', () => ({
  createClient: () => ({
    connect: async () => {},
    get: async () => null,
    set: async () => {}
  })
}))

async function searchPage(query: string, text: string) {
  const server = createServer((request, response) => {
    if (request.url === '/page') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(`<html><body><p>${text}</p></body></html>`)
      return
    }
    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify({
        query,
        results: [{ title: 'Page', url: `http://${request.headers.host}/page` }]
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
        body: JSON.stringify({ query, maxResults: 3, searchDepth: 'advanced' })
      })
    )
    const { results } = await response.json()
    return results as { content: string }[]
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

// Sentences are repeated because the crawler drops pages with too little text.
describe('advanced search query words', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    [
      'English',
      'owls hunting',
      'At night owls go out hunting for small animals. ',
      ['owls', 'hunting']
    ],
    [
      'Russian',
      'совы охота',
      'Ночью совы летают тихо и охота длится до утра. ',
      ['совы', 'охота']
    ],
    [
      'French',
      'santé école',
      'La santé des enfants est suivie par une école du quartier. ',
      ['santé', 'école']
    ],
    [
      'Korean with attached particles',
      '올빼미 사냥꾼',
      '밤에 올빼미는 숲에서 가장 조용한 사냥꾼으로 널리 알려져 있다. ',
      ['올빼미', '사냥꾼']
    ],
    [
      'Latin next to Korean',
      'python fastapi',
      '많은 개발자가 python으로 서버를 만들고 fastapi를 함께 사용한다. ',
      ['python', 'fastapi']
    ],
    [
      'Latin next to Thai',
      'python fastapi',
      'ทีมงาน ใช้pythonและfastapiทุกวัน ใน งาน ของ เรา. ',
      ['python', 'fastapi']
    ],
    [
      'English with footnote marks',
      'einstein relativity',
      'In 1905 Einstein¹ published his work on relativity² in a journal. ',
      ['Einstein', 'relativity']
    ]
  ])(
    'keeps a page matching query words: %s',
    async (_, query, sentence, words) => {
      const results = await searchPage(query, sentence.repeat(10))

      expect(results).toHaveLength(1)
      for (const word of words) {
        expect(results[0].content).toContain(`<mark>${word}</mark>`)
      }
    }
  )

  it.each([
    ['English', 'art form', 'The party started before people were informed. '],
    ['Russian', 'кот лес', 'Человек, который знал колесо, шёл домой пешком. '],
    ['French', 'caf th', 'Le café noir est servi avec du thé chaud ici. ']
  ])(
    'drops a page with query words only inside other words: %s',
    async (_, query, text) => {
      expect(await searchPage(query, text.repeat(10))).toEqual([])
    }
  )

  it.each([
    [
      'English',
      'cats in it',
      'A box with cats in it stood by the door. ',
      'Nobody knew who had left it there that night. '
    ],
    [
      'Russian',
      'ИИ в медицине',
      'Врачи обсудили ИИ в медицине на встрече. ',
      'Никто не знал, кто пришёл туда в тот вечер. '
    ]
  ])(
    'keeps a page that has the exact phrase once: %s',
    async (_, query, sentence, filler) => {
      const results = await searchPage(query, sentence + filler.repeat(10))

      expect(results).toHaveLength(1)
    }
  )
})
