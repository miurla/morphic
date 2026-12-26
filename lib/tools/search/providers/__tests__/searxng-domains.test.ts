import { afterEach, expect, it, vi } from 'vitest'

import { SearXNGSearchProvider } from '../searxng'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const stubSearXNG = () => {
  vi.stubEnv('SEARXNG_API_URL', 'https://search.example')
  const fetchMock = vi.fn(async (input: string | URL | Request) =>
    Response.json({
      query: new URL(String(input)).searchParams.get('q'),
      number_of_results: 3,
      results: [
        { title: 'Garden', url: 'https://garden.example/a', content: 'a' },
        { title: 'Forum', url: 'https://forum.example/b', content: 'b' },
        {
          url: 'https://forum.example/c',
          img_src: 'https://cdn.example/c.jpg'
        }
      ]
    })
  )
  vi.stubGlobal('fetch', fetchMock)
  return () => new URL(String(fetchMock.mock.calls[0][0])).searchParams
}

it.each([
  ['include', ['garden.example'], [], 'tomatoes site:garden.example'],
  ['exclude', [], ['forum.example'], 'tomatoes -site:forum.example']
])('applies %s domains', async (_name, include, exclude, sentQuery) => {
  const getParams = stubSearXNG()

  const result = await new SearXNGSearchProvider().search(
    'tomatoes',
    10,
    'basic',
    include,
    exclude
  )

  expect(getParams().get('q')).toBe(sentQuery)
  expect(getParams().has('site')).toBe(false)
  expect(result.results.map(({ url }) => url)).toEqual([
    'https://garden.example/a'
  ])
  expect(result.images).toEqual([])
  expect(result.query).toBe('tomatoes')
})
