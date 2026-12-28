import { DownloadError } from 'ai'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { guardedDownload } = vi.hoisted(() => ({ guardedDownload: vi.fn() }))

vi.mock('ai', async importOriginal => ({
  ...(await importOriginal<typeof import('ai')>()),
  createDownload: () => guardedDownload
}))

import {
  downloadModelFiles,
  MAX_STORAGE_DOWNLOAD_BYTES
} from '../model-download'

const PUBLIC_ENDPOINT = 'https://s3.example.com:8443'
const OBJECT = '/test-bucket/user-1/chats/chat-1/my%20file.png'
const SIGNATURE = '?X-Amz-Signature=abc%2Fdef&X-Amz-Expires=3600'

// A loopback server stands in for the storage: which Host header is sent is
// decided inside the HTTP client, so a mocked client could not show it.
let storage: http.Server
let storageOrigin: string
let requests: http.IncomingMessage[]
let respond: http.RequestListener

const supported = (url: string) => ({
  url: new URL(url),
  isUrlSupportedByModel: true
})
const unsupported = (url: string) => ({
  url: new URL(url),
  isUrlSupportedByModel: false
})

async function downloadFailure(url: string) {
  const error = await Promise.resolve(
    downloadModelFiles([unsupported(url)])
  ).catch((error: unknown) => error)
  expect(DownloadError.isInstance(error)).toBe(true)
  return error as DownloadError
}

describe('downloadModelFiles', () => {
  beforeEach(async () => {
    requests = []
    respond = (_, res) => {
      res.setHeader('content-type', 'image/png')
      res.end('image bytes')
    }
    storage = http.createServer((req, res) => {
      requests.push(req)
      respond(req, res)
    })
    await new Promise<void>(resolve => storage.listen(0, '127.0.0.1', resolve))
    storageOrigin = `http://127.0.0.1:${(storage.address() as AddressInfo).port}`

    guardedDownload.mockReset().mockImplementation(async ({ url }) => ({
      data: new TextEncoder().encode(`guarded ${url}`),
      mediaType: 'text/plain'
    }))

    vi.stubEnv('R2_BUCKET_NAME', 'test-bucket')
    vi.stubEnv('S3_ENDPOINT', PUBLIC_ENDPOINT)
    vi.stubEnv('S3_INTERNAL_ENDPOINT', storageOrigin)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    storage.closeAllConnections()
    await new Promise<void>(resolve => storage.close(() => resolve()))
  })

  it('sends the signed request to the internal endpoint as the public host', async () => {
    const [file] = await downloadModelFiles([
      unsupported(`${PUBLIC_ENDPOINT}${OBJECT}${SIGNATURE}`)
    ])

    expect(new TextDecoder().decode(file?.data)).toBe('image bytes')
    expect(file?.mediaType).toBe('image/png')
    expect(requests).toHaveLength(1)
    expect(requests[0].method).toBe('GET')
    expect(requests[0].url).toBe(`${OBJECT}${SIGNATURE}`)
    expect(requests[0].headers.host).toBe('s3.example.com:8443')
    expect(guardedDownload).not.toHaveBeenCalled()
  })

  it('fetches the presigned URL itself without an internal endpoint', async () => {
    vi.stubEnv('S3_ENDPOINT', storageOrigin)
    vi.stubEnv('S3_INTERNAL_ENDPOINT', undefined)

    const [file] = await downloadModelFiles([
      unsupported(`${storageOrigin}${OBJECT}${SIGNATURE}`)
    ])

    expect(file?.mediaType).toBe('image/png')
    expect(requests[0].url).toBe(`${OBJECT}${SIGNATURE}`)
    expect(requests[0].headers.host).toBe(new URL(storageOrigin).host)
    expect(guardedDownload).not.toHaveBeenCalled()
  })

  it.each([
    ['another bucket', `${PUBLIC_ENDPOINT}/other-bucket/file.png`],
    ['a path outside the bucket', `${PUBLIC_ENDPOINT}/test-bucket/../admin`],
    ['another port', `https://s3.example.com:9999${OBJECT}`],
    ['another scheme', `http://s3.example.com:8443${OBJECT}`],
    ['another host', `https://files.example.com${OBJECT}`],
    [
      'the public endpoint as user info',
      `https://s3.example.com:8443@evil.example${OBJECT}`
    ],
    ['a private address', 'http://169.254.169.254/latest/meta-data/']
  ])('leaves %s to the default download', async (_, url) => {
    const [file] = await downloadModelFiles([unsupported(url)])

    expect(guardedDownload).toHaveBeenCalledExactlyOnceWith({
      url: new URL(url)
    })
    expect(new TextDecoder().decode(file?.data)).toMatch(/^guarded /)
    expect(requests).toHaveLength(0)
  })

  it('leaves the internal endpoint itself to the default download', async () => {
    await downloadModelFiles([unsupported(`${storageOrigin}${OBJECT}`)])

    expect(guardedDownload).toHaveBeenCalledOnce()
    expect(requests).toHaveLength(0)
  })

  it('refuses private addresses through the real default download', async () => {
    const { createDownload } = await vi.importActual<typeof import('ai')>('ai')
    guardedDownload.mockImplementation(createDownload())

    const error = await downloadFailure('http://169.254.169.254/latest/')

    expect(error.message).toMatch(/not allowed/)
  })

  it('passes on URLs the model fetches itself', async () => {
    await expect(
      downloadModelFiles([
        supported(`${PUBLIC_ENDPOINT}${OBJECT}${SIGNATURE}`),
        supported('https://files.example.com/a.png')
      ])
    ).resolves.toEqual([null, null])

    expect(requests).toHaveLength(0)
    expect(guardedDownload).not.toHaveBeenCalled()
  })

  it('does not follow a redirect', async () => {
    respond = (_, res) => {
      res.writeHead(302, { location: `${storageOrigin}/elsewhere` }).end()
    }

    const url = `${PUBLIC_ENDPOINT}${OBJECT}${SIGNATURE}`
    const error = await downloadFailure(url)

    expect(error).toMatchObject({ url, statusCode: 302 })
    expect(requests).toHaveLength(1)
  })

  it('reports the status when the storage refuses the signature', async () => {
    respond = (_, res) => {
      res.writeHead(403).end('SignatureDoesNotMatch')
    }

    const url = `${PUBLIC_ENDPOINT}${OBJECT}${SIGNATURE}`

    expect(await downloadFailure(url)).toMatchObject({ url, statusCode: 403 })
  })

  it('reports an internal endpoint it cannot use', async () => {
    vi.stubEnv('S3_INTERNAL_ENDPOINT', 's3:9001')

    const url = `${PUBLIC_ENDPOINT}${OBJECT}`

    expect(await downloadFailure(url)).toMatchObject({
      url,
      cause: expect.any(Error)
    })
  })

  it('accepts a body at the size limit and refuses one past it', async () => {
    let size = MAX_STORAGE_DOWNLOAD_BYTES
    // Chunked, so there is no Content-Length to give the size away.
    respond = (_, res) => {
      res.write(Buffer.alloc(size - 1))
      res.end('x')
    }
    const url = `${PUBLIC_ENDPOINT}${OBJECT}`

    const [file] = await downloadModelFiles([unsupported(url)])
    expect(file?.data).toHaveLength(MAX_STORAGE_DOWNLOAD_BYTES)

    size += 1
    expect((await downloadFailure(url)).message).toMatch(/maximum size/)
  })

  it.each([
    ['before the storage answers', false],
    ['in the middle of the body', true]
  ])('closes the connection when the turn is cancelled %s', async (_, body) => {
    const controller = new AbortController()
    const closed = new Promise<void>(resolve => {
      respond = (_, res) => {
        res.on('close', resolve)
        if (body) res.write('partial')
        setTimeout(() => controller.abort(), 20)
      }
    })

    await expect(
      downloadModelFiles(
        [unsupported(`${PUBLIC_ENDPOINT}${OBJECT}`)],
        controller.signal
      )
    ).rejects.toSatisfy(DownloadError.isInstance)
    await closed
  })

  it('passes the abort signal to the default download', async () => {
    const abortSignal = new AbortController().signal
    const url = 'https://files.example.com/a.png'

    await downloadModelFiles([unsupported(url)], abortSignal)

    expect(guardedDownload).toHaveBeenCalledExactlyOnceWith({
      url: new URL(url),
      abortSignal
    })
  })

  it('keeps the order of a mixed batch', async () => {
    // The first file answers last.
    respond = (req, res) => {
      setTimeout(() => res.end(req.url), req.url?.includes('slow') ? 50 : 0)
    }

    const files = await downloadModelFiles([
      unsupported(`${PUBLIC_ENDPOINT}/test-bucket/slow.png`),
      supported('https://files.example.com/a.png'),
      unsupported('https://files.example.com/b.png'),
      unsupported(`${PUBLIC_ENDPOINT}/test-bucket/fast.png`)
    ])

    expect(
      files.map(file => file && new TextDecoder().decode(file.data))
    ).toEqual([
      '/test-bucket/slow.png',
      null,
      'guarded https://files.example.com/b.png',
      '/test-bucket/fast.png'
    ])
  })

  it('leaves everything to the default download without S3_ENDPOINT', async () => {
    vi.stubEnv('S3_ENDPOINT', undefined)
    vi.stubEnv('R2_ACCOUNT_ID', 'account-id')
    const r2Url =
      'https://test-bucket.account-id.r2.cloudflarestorage.com/user-1/a.png'

    const files = await downloadModelFiles([
      unsupported(r2Url),
      unsupported(`${PUBLIC_ENDPOINT}${OBJECT}`),
      supported(r2Url)
    ])

    expect(guardedDownload).toHaveBeenCalledTimes(2)
    expect(files[2]).toBeNull()
    expect(requests).toHaveLength(0)
  })
})
