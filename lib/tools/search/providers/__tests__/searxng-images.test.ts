import { afterEach, expect, it, vi } from 'vitest'

import { SearXNGSearchProvider } from '../searxng'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each(['http', 'https'])(
  'resolves image origins on a %s instance',
  async scheme => {
    const instance = `${scheme}://search.example`
    vi.stubEnv('SEARXNG_API_URL', instance)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          query: 'owls',
          number_of_results: 4,
          results: [
            {
              title: 'Owls',
              url: 'https://source.example/owls',
              content: 'Birds'
            },
            { img_src: '//media.example/owl.jpg' },
            { img_src: '/image_proxy?i=owl' },
            { img_src: 'https://images.example/snowy.jpg' }
          ]
        })
      )
    )

    const result = await new SearXNGSearchProvider().search('owls')
    expect(result.images).toEqual([
      `${scheme}://media.example/owl.jpg`,
      `${instance}/image_proxy?i=owl`,
      'https://images.example/snowy.jpg'
    ])
    expect(result.results[0].url).toBe('https://source.example/owls')
  }
)
