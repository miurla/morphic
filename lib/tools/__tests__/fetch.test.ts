import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import {
  getToolFailureMessage,
  type ToolFailureError
} from '@/lib/errors/tool-error'
import { createFetchTool, fetchTool } from '@/lib/tools/fetch'
import { createCitationLabelAllocator } from '@/lib/utils/citation'

const url = 'https://example.com/resource'

async function fetchRegular(
  body: string | Uint8Array<ArrayBuffer>,
  contentType: string
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(body, { headers: { 'content-type': contentType } })
    )
  )

  const result = fetchTool.execute?.(
    { url, type: 'regular' },
    { toolCallId: 'fetch', messages: [], context: {} }
  )
  const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()

  await iterator.next()
  return iterator.next()
}

describe('regular fetch content types', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('keeps decoded titles and plain text well formed at the limits', async () => {
    const prefix = 'a'.repeat(99)
    const html = await fetchRegular(
      `<title>${prefix}&#x1f680;</title>`,
      'text/html'
    )
    expect(html.value).toMatchObject({ results: [{ title: prefix + '...' }] })

    const body = 'b'.repeat(49999)
    const text = await fetchRegular(body + '\u{1f680}', 'text/plain')
    expect(text.value).toMatchObject({
      results: [{ content: body + '...[truncated]' }]
    })
  })

  it('returns JSON verbatim', async () => {
    const body = '{\n  "markup": "<value>",\n  "spaced": "a   b"\n}'
    const result = await fetchRegular(body, 'application/json; charset=utf-8')

    expect(result.value).toMatchObject({
      results: [{ content: body, title: 'example.com', url }],
      state: 'complete'
    })
  })

  it('accepts structured JSON media types', async () => {
    const result = await fetchRegular('{"data":[]}', 'application/vnd.api+json')

    expect(result.value).toMatchObject({ state: 'complete' })
  })

  it('returns plain text without tag stripping', async () => {
    const body = 'Keep <literal> tags and   whitespace.'
    const result = await fetchRegular(body, 'text/plain')

    expect(result.value).toMatchObject({ results: [{ content: body }] })
  })

  it('continues to process HTML content', async () => {
    const result = await fetchRegular(
      '<html><title>Page title</title><body>Hello <strong>world</strong><script>bad()</script></body></html>',
      'text/html'
    )

    expect(result.value).toMatchObject({
      results: [{ content: 'Page title Hello world', title: 'Page title' }]
    })
  })

  it('decodes entities in the page title', async () => {
    const result = await fetchRegular(
      '<html><title>Tom &amp; Jerry&#8217;s&nbsp;big&#160;guide&#xA0;1</title><body>Hello</body></html>',
      'text/html'
    )

    expect(result.value).toMatchObject({
      results: [{ title: 'Tom & Jerry\u2019s big guide 1' }]
    })
  })

  it('keeps the body of XHTML with self-closing scripts', async () => {
    const result = await fetchRegular(
      '<html><head><script src="a.js" /></head><body>Lead<script>x</script></body></html>',
      'application/xhtml+xml'
    )

    expect(result.value).toMatchObject({ results: [{ content: 'Lead' }] })
  })

  it('labels results from the allocator seed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('Fetched body', {
            headers: { 'content-type': 'text/plain' }
          })
      )
    )
    const tool = createFetchTool({
      labelAllocator: createCitationLabelAllocator(7)
    })
    const result = tool.execute?.(
      { url, type: 'regular' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()

    await iterator.next()
    const complete = await iterator.next()

    expect(complete.value).toMatchObject({
      results: [{ label: 'S7', url }],
      state: 'complete'
    })
  })

  it('rejects unsupported content types', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = fetchRegular('PDF', 'application/pdf')

    await expect(result).rejects.toThrow(
      'Unsupported content type: application/pdf'
    )
  })
})

describe('regular fetch character encodings', () => {
  const page = (head = '') =>
    `<html><head>${head}<title>Совы</title></head><body>Ночные птицы</body></html>`
  const decoded = { title: 'Совы', content: 'Совы Ночные птицы' }

  // Covers А-я only, which windows-1251 keeps in Unicode order from 0xC0.
  const windows1251 = (text: string) =>
    Buffer.from(
      text.replace(/[А-я]/g, char =>
        String.fromCharCode(char.charCodeAt(0) - 0x410 + 0xc0)
      ),
      'latin1'
    )

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    [
      'windows-1251 from the header',
      windows1251(page()),
      'text/html; charset=windows-1251',
      decoded
    ],
    [
      'windows-1251 from a meta charset',
      windows1251(page('<meta charset="windows-1251">')),
      'text/html',
      decoded
    ],
    [
      'windows-1251 from a meta http-equiv',
      windows1251(
        page(
          '<meta http-equiv="Content-Type" content="text/html; charset=windows-1251">'
        )
      ),
      'text/html',
      decoded
    ],
    [
      'Shift_JIS from the header',
      Buffer.from(
        '<html><title>\x93\xfa\x96\x7b\x8c\xea</title><body>\x93\xfa\x96\x7b</body></html>',
        'latin1'
      ),
      'text/html; charset=Shift_JIS',
      { title: '日本語', content: '日本語 日本' }
    ],
    [
      'windows-1251 plain text',
      windows1251('Ночные птицы'),
      'text/plain; charset=windows-1251',
      { content: 'Ночные птицы' }
    ],
    [
      'UTF-16LE from the byte order mark',
      Buffer.from(`\ufeff${page()}`, 'utf16le'),
      'text/html',
      decoded
    ]
  ])('decodes %s', async (_, body, contentType, expected) => {
    const result = await fetchRegular(body, contentType)

    expect(result.value).toMatchObject({ results: [expected] })
  })

  it.each([
    ['without a declaration', page(), 'text/html'],
    [
      'with an unknown charset label',
      page(),
      'text/html; charset=no-such-charset'
    ],
    [
      'when the header contradicts the meta charset',
      page('<meta charset="windows-1251">'),
      'text/html; charset=utf-8'
    ],
    [
      'when a meta description mentions a charset',
      page(
        '<meta name="description" content="text/html; charset=windows-1251">'
      ),
      'text/html'
    ],
    [
      'when a meta charset is commented out',
      page('<!-- <meta charset="windows-1251"> -->'),
      'text/html'
    ]
  ])('reads a page as UTF-8 %s', async (_, body, contentType) => {
    const result = await fetchRegular(body, contentType)

    expect(result.value).toMatchObject({ results: [decoded] })
  })

  it('reads JSON as UTF-8 whatever its header says', async () => {
    const body = '{"title":"Совы"}'
    const result = await fetchRegular(
      body,
      'application/json; charset=iso-8859-1'
    )

    expect(result.value).toMatchObject({ results: [{ content: body }] })
  })
})

describe('crawl4ai extraction', () => {
  const baseUrl = 'http://crawl4ai.internal:11235'
  const pageResponse = {
    success: true,
    results: [
      {
        url,
        redirected_url: url,
        success: true,
        markdown: {
          fit_markdown: '# Fitted page\n\nBody text.',
          raw_markdown: '# Fitted page\n\nBody text.'
        },
        metadata: { title: 'Fitted page' }
      }
    ]
  }

  function fetchCrawl4ai(handler: (init: RequestInit) => Response) {
    type FetchLike = (
      url: string | URL | Request,
      init?: RequestInit
    ) => Promise<Response>
    const fetchMock = vi.fn<FetchLike>(async (_url, init) =>
      handler(init ?? {})
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('CRAWL4AI_BASE_URL', baseUrl)
    return fetchMock
  }

  type FetchMock = {
    mock: { calls: Array<[string | URL | Request, RequestInit?]> }
  }

  function crawlBody(call: 0 | 1): {
    urls: string[]
    crawler_config: Record<string, unknown>
  } {
    const fetchMock = globalThis.fetch as unknown as FetchMock
    return JSON.parse(fetchMock.mock.calls[call]?.[1]?.body as string) as {
      urls: string[]
      crawler_config: Record<string, unknown>
    }
  }

  async function runCrawl4ai(type: 'regular' | 'api' = 'api') {
    const result = fetchTool.execute?.(
      { url, type },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()

    await iterator.next()
    return iterator.next()
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('routes regular-type fetches through crawl4ai when configured', async () => {
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )

    const result = fetchTool.execute?.(
      { url, type: 'regular' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()
    const complete = await iterator.next()

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${baseUrl}/crawl`)
    expect(complete.value).toMatchObject({
      state: 'complete',
      results: [
        {
          title: 'Fitted page',
          content: pageResponse.results[0].markdown.fit_markdown,
          url
        }
      ]
    })
  })

  it('does not split surrogate pairs in extracted titles or markdown', async () => {
    const title = 'a'.repeat(99)
    const content = 'b'.repeat(49999)
    fetchCrawl4ai(() =>
      Response.json({
        success: true,
        results: [
          {
            ...pageResponse.results[0],
            metadata: { title: title + '\u{1f680}' },
            markdown: { fit_markdown: content + '\u{1f680}' }
          }
        ]
      })
    )

    const result = await runCrawl4ai()
    expect(result.value).toMatchObject({
      results: [{ title: title + '...', content }]
    })
  })

  it('renders pages with the fit generator on the first pass', async () => {
    fetchCrawl4ai(() => new Response(JSON.stringify(pageResponse)))

    await runCrawl4ai()

    expect(crawlBody(0).crawler_config).toMatchObject({
      markdown_generator: {
        type: 'DefaultMarkdownGenerator',
        params: {
          content_filter: { type: 'PruningContentFilterLXML', params: {} }
        }
      }
    })
  })

  it('retries a PDF with the dedicated strategy when the page pass yields nothing', async () => {
    const pdfUrl = 'https://example.com/paper.pdf'
    const crawlResponse = {
      success: true,
      results: [
        {
          url: pdfUrl,
          redirected_url: pdfUrl,
          success: true,
          markdown: { raw_markdown: 'PDF text content', fit_markdown: '' },
          metadata: { title: 'A Paper' }
        }
      ]
    }
    const fetchMock = fetchCrawl4ai(init =>
      JSON.parse(String(init?.body)).crawler_config.scraping_strategy
        ? new Response(JSON.stringify(crawlResponse))
        : new Response(
            JSON.stringify({
              success: true,
              results: [
                {
                  url: pdfUrl,
                  success: true,
                  markdown: { fit_markdown: '', raw_markdown: '' }
                }
              ]
            })
          )
    )

    const result = fetchTool.execute?.(
      { url: pdfUrl, type: 'regular' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()
    const complete = await iterator.next()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${baseUrl}/crawl`)
    expect(crawlBody(1).crawler_config).toMatchObject({
      scraping_strategy: { type: 'PDFContentScrapingStrategy', params: {} }
    })
    expect(complete.value).toMatchObject({
      state: 'complete',
      results: [{ title: 'A Paper', content: 'PDF text content', url: pdfUrl }]
    })
  })

  it('falls back to raw markdown when the fit pruner drops everything', async () => {
    const sparse = {
      success: true,
      results: [
        {
          url,
          success: true,
          markdown: { fit_markdown: '', raw_markdown: 'just a line' },
          metadata: null
        }
      ]
    }
    fetchCrawl4ai(() => new Response(JSON.stringify(sparse)))

    const complete = await runCrawl4ai()

    expect(complete.value).toMatchObject({
      results: [{ title: 'example.com', content: 'just a line' }]
    })
  })

  it('uses the redirected URL from the crawl result', async () => {
    const moved = {
      success: true,
      results: [
        {
          url,
          redirected_url: 'https://www.example.com/final',
          success: true,
          markdown: { fit_markdown: 'moved content' },
          metadata: null
        }
      ]
    }
    fetchCrawl4ai(() => new Response(JSON.stringify(moved)))

    const complete = await runCrawl4ai()

    expect(complete.value).toMatchObject({
      results: [{ url: 'https://www.example.com/final' }]
    })
  })

  it('posts the page pass to /crawl with fit mode', async () => {
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )

    await runCrawl4ai()

    expect(crawlBody(0).urls).toEqual([url])
  })

  it('prefers crawl4ai over Jina when both are configured', async () => {
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )
    vi.stubEnv('JINA_API_KEY', 'test-jina-key')

    await runCrawl4ai()

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${baseUrl}/crawl`)
  })

  it('normalizes a trailing slash on the configured base URL', async () => {
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )
    vi.stubEnv('CRAWL4AI_BASE_URL', `${baseUrl}/`)

    await runCrawl4ai()

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${baseUrl}/crawl`)
  })

  it('normalizes multiple trailing slashes on the configured base URL', async () => {
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )
    vi.stubEnv('CRAWL4AI_BASE_URL', `${baseUrl}///`)

    await runCrawl4ai()

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${baseUrl}/crawl`)
  })

  it('sends no Authorization header without an API key', async () => {
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )

    await runCrawl4ai()

    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty(
      'Authorization'
    )
  })

  it('tells the model both types read PDFs only when configured', () => {
    const unsupported = 'does NOT support PDFs'
    const describeTool = () => {
      const tool = createFetchTool()
      return `${tool.description} ${JSON.stringify(z.toJSONSchema(tool.inputSchema as z.ZodType))}`
    }

    expect(describeTool()).toContain(unsupported)

    vi.stubEnv('CRAWL4AI_BASE_URL', baseUrl)

    expect(describeTool()).not.toContain(unsupported)
  })

  it('sends the API key when one is configured', async () => {
    vi.stubEnv('CRAWL4AI_API_KEY', 'test-crawl4ai-key')
    const fetchMock = fetchCrawl4ai(
      () => new Response(JSON.stringify(pageResponse))
    )

    await runCrawl4ai()

    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer test-crawl4ai-key'
    })
  })

  it.each(['Jina', 'Tavily'])('keeps %s cuts well formed', async provider => {
    const title = 'a'.repeat(99)
    const content = title + '\u{1f680}' + 'b'.repeat(49898)
    const raw = content + '\u{1f680}'
    const jina = provider === 'Jina'
    vi.stubEnv('JINA_API_KEY', jina ? 'test-jina-key' : '')
    vi.stubEnv('TAVILY_API_KEY', 'test-tavily-key')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          jina
            ? { data: { title, content: raw, url } }
            : { results: [{ raw_content: raw, url }] }
        )
      )
    )

    const result = await runCrawl4ai()
    expect(result.value).toMatchObject({ results: [{ title, content }] })
  })

  it('falls back to Tavily Extract without CRAWL4AI_BASE_URL', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    type FetchLike = (url: string | URL | Request) => Promise<Response>
    const fetchMock = vi.fn<FetchLike>(
      async () => new Response(JSON.stringify({ results: [] }))
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('TAVILY_API_KEY', 'test-tavily-key')

    await expect(runCrawl4ai()).rejects.toThrow(
      'No results returned from content extraction service'
    )
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.tavily.com/extract')
  })

  it('keeps regular fetches direct without CRAWL4AI_BASE_URL', async () => {
    type FetchLike = (url: string | URL | Request) => Promise<Response>
    const fetchMock = vi.fn<FetchLike>(
      async () =>
        new Response(
          '<html><title>Page title</title><body>Hello</body></html>',
          {
            headers: { 'content-type': 'text/html' }
          }
        )
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = fetchTool.execute?.(
      { url, type: 'regular' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()
    const complete = await iterator.next()

    expect(fetchMock.mock.calls[0]?.[0]).toBe(url)
    expect(complete.value).toMatchObject({
      results: [{ content: 'Page title Hello' }]
    })
  })

  it('sends regular fetches to Tavily Extract with FETCH_REGULAR_VIA_API', async () => {
    type FetchLike = (url: string | URL | Request) => Promise<Response>
    const fetchMock = vi.fn<FetchLike>(
      async () =>
        new Response(
          JSON.stringify({ results: [{ url, raw_content: 'Extracted' }] })
        )
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('TAVILY_API_KEY', 'test-tavily-key')
    vi.stubEnv('FETCH_REGULAR_VIA_API', 'true')

    const result = fetchTool.execute?.(
      { url, type: 'regular' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()
    const complete = await iterator.next()

    expect(fetchMock.mock.calls).toHaveLength(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.tavily.com/extract')
    expect(complete.value).toMatchObject({
      results: [{ content: 'Extracted', url }]
    })
  })

  it('rejects an unsuccessful crawl4ai response', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchCrawl4ai(
      () => new Response(JSON.stringify({ detail: 'boom' }), { status: 500 })
    )

    await expect(runCrawl4ai()).rejects.toThrow(
      'crawl4ai request failed: HTTP 500'
    )
  })

  it('reports the server error when both passes yield nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = {
      success: true,
      results: [
        {
          url,
          success: false,
          error_message: 'seek of closed file',
          markdown: null
        }
      ]
    }
    fetchCrawl4ai(() => new Response(JSON.stringify(failing)))

    await expect(runCrawl4ai()).rejects.toThrow('seek of closed file')
  })

  it('refuses a private result URL reported by the crawler', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const internal = {
      success: true,
      results: [
        {
          url,
          redirected_url: 'http://169.254.169.254/latest/meta-data/',
          success: true,
          markdown: { fit_markdown: 'stolen credentials' },
          metadata: null
        }
      ]
    }
    fetchCrawl4ai(() => new Response(JSON.stringify(internal)))

    await expect(runCrawl4ai()).rejects.toThrow('Blocked fetch URL.')
  })
})

describe('regular fetch timeout', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('times out when the body stalls after the headers arrive', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown, init?: RequestInit) => {
        // Never closes on its own; like the platform fetch, only an abort
        // of the request signal ends a pending body read.
        const body = new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener('abort', () =>
              controller.error(init.signal?.reason)
            )
          }
        })
        return new Response(body, {
          headers: { 'content-type': 'text/html' }
        })
      })
    )

    const result = fetchTool.execute?.(
      { url, type: 'regular' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()

    const settled = expect(iterator.next()).rejects.toThrow(
      'Request timeout after 10 seconds'
    )
    await vi.advanceTimersByTimeAsync(10000)
    await settled
  })
})

describe('extraction service timeouts', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each([
    ['Jina', 'test-jina-key'],
    ['Tavily', '']
  ])('gives up on a %s response that stalls', async (_, jinaKey) => {
    vi.stubEnv('CRAWL4AI_BASE_URL', '')
    vi.stubEnv('JINA_API_KEY', jinaKey)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const controller = new AbortController()
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(controller.signal)
    // Headers arrive, the body never does.
    const fetchMock = vi.fn(
      async (_input: string, init?: RequestInit) =>
        new Response(
          new ReadableStream({
            start(stream) {
              init?.signal?.addEventListener('abort', () =>
                stream.error(init.signal?.reason)
              )
            }
          })
        )
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = fetchTool.execute?.(
      { url, type: 'api' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()
    const pending = iterator.next()
    const failure = expect(pending).rejects.toMatchObject({
      originalMessage: 'The operation was aborted due to timeout'
    })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // What AbortSignal.timeout aborts with; this DOM's DOMException is no Error.
    controller.abort(
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError'
      })
    )

    await failure
    expect(timeout).toHaveBeenCalledWith(60000)
  })
})

describe('extraction service HTTP errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function extractionFailure(jinaKey: string, response: Response) {
    vi.stubEnv('CRAWL4AI_BASE_URL', '')
    vi.stubEnv('JINA_API_KEY', jinaKey)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response)
    )

    const result = fetchTool.execute?.(
      { url, type: 'api' },
      { toolCallId: 'fetch', messages: [], context: {} }
    )
    const iterator = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    await iterator.next()

    return iterator.next().then(
      () => {
        throw new Error('Expected fetch tool to throw')
      },
      (error: ToolFailureError) => error
    )
  }

  it.each([
    ['Jina Reader', 'test-jina-key'],
    ['Tavily Extract', '']
  ])('reports a %s rate limit as one', async (service, jinaKey) => {
    const error = await extractionFailure(
      jinaKey,
      new Response(JSON.stringify({ data: null }), {
        status: 429,
        statusText: 'Too Many Requests'
      })
    )

    expect(error.originalMessage).toBe(
      `${service} request failed: HTTP 429 Too Many Requests`
    )
    expect(getToolFailureMessage(error)).toBe(
      'The page is rate limiting requests. Please try again shortly.'
    )
  })

  it.each([
    ['Jina Reader', 'test-jina-key'],
    ['Tavily Extract', '']
  ])('reports a %s error page as an outage', async (service, jinaKey) => {
    const error = await extractionFailure(
      jinaKey,
      new Response('<html>Bad gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway'
      })
    )

    expect(error.originalMessage).toBe(
      `${service} request failed: HTTP 502 Bad Gateway`
    )
    expect(getToolFailureMessage(error)).toBe(
      'The page is temporarily unavailable. Please try again shortly.'
    )
  })
})
