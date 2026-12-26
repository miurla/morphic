import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const s3Mocks = vi.hoisted(() => {
  const send = vi.fn()
  const S3Client = vi.fn(function () {
    return { send }
  })

  class ListObjectsV2Command {
    input: unknown

    constructor(input: unknown) {
      this.input = input
    }
  }

  class DeleteObjectsCommand {
    input: unknown

    constructor(input: unknown) {
      this.input = input
    }
  }

  class GetObjectCommand {
    input: unknown

    constructor(input: unknown) {
      this.input = input
    }
  }

  class HeadObjectCommand {
    input: unknown

    constructor(input: unknown) {
      this.input = input
    }
  }

  return {
    DeleteObjectsCommand,
    GetObjectCommand,
    HeadObjectCommand,
    ListObjectsV2Command,
    S3Client,
    getSignedUrl: vi.fn(),
    send
  }
})

vi.mock('@aws-sdk/client-s3', () => ({
  DeleteObjectsCommand: s3Mocks.DeleteObjectsCommand,
  GetObjectCommand: s3Mocks.GetObjectCommand,
  HeadObjectCommand: s3Mocks.HeadObjectCommand,
  ListObjectsV2Command: s3Mocks.ListObjectsV2Command,
  S3Client: s3Mocks.S3Client
}))

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: s3Mocks.getSignedUrl
}))

const originalEnv = {
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
  R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
  R2_PUBLIC_URL: process.env.R2_PUBLIC_URL,
  R2_SIGNED_URL_EXPIRES_SECONDS: process.env.R2_SIGNED_URL_EXPIRES_SECONDS,
  R2_SIGNED_URL_STABILITY_WINDOW_SECONDS:
    process.env.R2_SIGNED_URL_STABILITY_WINDOW_SECONDS,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_INTERNAL_ENDPOINT: process.env.S3_INTERNAL_ENDPOINT
}

async function importR2Client() {
  vi.resetModules()
  return import('../r2-client')
}

describe('R2 client', () => {
  beforeEach(() => {
    s3Mocks.send.mockReset()
    s3Mocks.getSignedUrl.mockReset()
    s3Mocks.S3Client.mockClear()

    process.env.R2_ACCESS_KEY_ID = 'test-access-key'
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret-key'
    process.env.R2_BUCKET_NAME = 'test-bucket'
    process.env.R2_PUBLIC_URL = 'https://uploads.example.com'
    process.env.R2_SIGNED_URL_EXPIRES_SECONDS = '3600'
    delete process.env.R2_SIGNED_URL_STABILITY_WINDOW_SECONDS
    process.env.S3_ENDPOINT = 'https://r2.example.com'
    delete process.env.R2_ACCOUNT_ID
    delete process.env.S3_INTERNAL_ENDPOINT
  })

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  })

  it('counts deleted objects when object storage deletion succeeds', async () => {
    s3Mocks.send
      .mockResolvedValueOnce({
        Contents: [
          { Key: 'user-id/file-1.png' },
          { Key: 'user-id/file-2.png' }
        ],
        IsTruncated: false
      })
      .mockResolvedValueOnce({})

    const { deleteObjectsByPrefix } = await importR2Client()

    await expect(deleteObjectsByPrefix('user-id/')).resolves.toEqual({
      deletedCount: 2,
      skipped: false
    })

    expect(s3Mocks.send).toHaveBeenCalledTimes(2)
    expect(s3Mocks.send.mock.calls[1][0]).toBeInstanceOf(
      s3Mocks.DeleteObjectsCommand
    )
    expect((s3Mocks.send.mock.calls[1][0] as any).input.Delete.Objects).toEqual(
      [{ Key: 'user-id/file-1.png' }, { Key: 'user-id/file-2.png' }]
    )
  })

  it('fails when object storage reports per-object delete errors', async () => {
    s3Mocks.send
      .mockResolvedValueOnce({
        Contents: [
          { Key: 'user-id/file-1.png' },
          { Key: 'user-id/file-2.png' }
        ],
        IsTruncated: false
      })
      .mockResolvedValueOnce({
        Errors: [{ Code: 'AccessDenied', Key: 'user-id/file-2.png' }]
      })

    const { deleteObjectsByPrefix } = await importR2Client()

    await expect(deleteObjectsByPrefix('user-id/')).rejects.toThrow(
      'Failed to delete 1 object(s) from storage: user-id/file-2.png'
    )
  })

  it('does not require a public URL for object storage configuration', async () => {
    delete process.env.R2_PUBLIC_URL

    const { isObjectStorageConfigured } = await importR2Client()

    expect(isObjectStorageConfigured()).toBe(true)
  })

  it('creates signed file URLs from object keys', async () => {
    s3Mocks.getSignedUrl.mockResolvedValue('https://signed.example.com/file')

    const { getSignedFileUrl } = await importR2Client()

    await expect(getSignedFileUrl('/user-id/file.png')).resolves.toBe(
      'https://signed.example.com/file'
    )
    expect(s3Mocks.getSignedUrl).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(s3Mocks.GetObjectCommand),
      { expiresIn: 3600, signingDate: expect.any(Date) }
    )
    expect((s3Mocks.getSignedUrl.mock.calls[0][1] as any).input).toEqual({
      Bucket: 'test-bucket',
      Key: 'user-id/file.png'
    })
  })

  describe('S3_INTERNAL_ENDPOINT', () => {
    const clientConfigs = () =>
      s3Mocks.S3Client.mock.calls.map(
        call => (call as unknown[])[0] as Record<string, unknown>
      )
    /** Endpoint of the client each `send` or `getSignedUrl` call went to. */
    const endpointOf = (client: unknown) =>
      clientConfigs()[
        s3Mocks.S3Client.mock.results.findIndex(r => r.value === client)
      ].endpoint
    const sentTo = () => s3Mocks.send.mock.contexts.map(endpointOf)

    it('sends every server request there', async () => {
      process.env.S3_INTERNAL_ENDPOINT = 'http://s3:9001/'
      const { deleteObjectsByPrefix, getObjectContentMd5, getR2Client } =
        await importR2Client()

      // The upload route sends its PutObject through getR2Client.
      s3Mocks.send.mockResolvedValue({})
      await getR2Client().send({} as never)
      await getObjectContentMd5('user-id/file.png')
      s3Mocks.send.mockResolvedValueOnce({ Contents: [{ Key: 'user-id/a' }] })
      await deleteObjectsByPrefix('user-id/')

      expect(
        s3Mocks.send.mock.calls.slice(1).map(([command]) => command)
      ).toEqual([
        expect.any(s3Mocks.HeadObjectCommand),
        expect.any(s3Mocks.ListObjectsV2Command),
        expect.any(s3Mocks.DeleteObjectsCommand)
      ])
      expect(sentTo()).toEqual(Array(4).fill('http://s3:9001'))
    })

    it('still signs URLs for the public endpoint', async () => {
      process.env.S3_INTERNAL_ENDPOINT = 'http://s3:9001'
      const { getR2Client, getSignedFileUrl } = await importR2Client()

      getR2Client()
      await getSignedFileUrl('user-id/file.png')

      expect(endpointOf(s3Mocks.getSignedUrl.mock.calls[0][0])).toBe(
        'https://r2.example.com'
      )
      const [server, presign] = clientConfigs()
      expect(presign).toEqual({ ...server, endpoint: 'https://r2.example.com' })
      expect(server).toMatchObject({ region: 'auto', forcePathStyle: true })
    })

    it('signs a URL that carries the public origin', async () => {
      process.env.S3_INTERNAL_ENDPOINT = 'http://s3:9001'
      const { S3Client, GetObjectCommand } =
        await vi.importActual<typeof import('@aws-sdk/client-s3')>(
          '@aws-sdk/client-s3'
        )
      const { getSignedUrl } = await vi.importActual<
        typeof import('@aws-sdk/s3-request-presigner')
      >('@aws-sdk/s3-request-presigner')
      s3Mocks.getSignedUrl.mockImplementation((client, command, options) =>
        getSignedUrl(
          new S3Client(
            clientConfigs()[
              s3Mocks.S3Client.mock.results.findIndex(r => r.value === client)
            ]
          ),
          new GetObjectCommand(command.input),
          options
        )
      )
      const { getObjectKeyFromSignedUrl, getSignedFileUrl } =
        await importR2Client()

      const url = await getSignedFileUrl('user-id/my file.png')

      expect(new URL(url).origin).toBe('https://r2.example.com')
      expect(getObjectKeyFromSignedUrl(url)).toBe('user-id/my file.png')
      expect(
        getObjectKeyFromSignedUrl('http://s3:9001/test-bucket/user-id/file.png')
      ).toBeUndefined()
    })

    it('uses one client on the public endpoint when unset or blank', async () => {
      for (const value of [undefined, '']) {
        s3Mocks.S3Client.mockClear()
        if (value !== undefined) process.env.S3_INTERNAL_ENDPOINT = value
        const { getR2Client, getSignedFileUrl } = await importR2Client()

        await getSignedFileUrl('user-id/file.png')

        expect(s3Mocks.getSignedUrl.mock.lastCall?.[0]).toBe(getR2Client())
        expect(clientConfigs()).toEqual([
          {
            region: 'auto',
            endpoint: 'https://r2.example.com',
            forcePathStyle: true,
            credentials: {
              accessKeyId: 'test-access-key',
              secretAccessKey: 'test-secret-key'
            }
          }
        ])
      }
    })

    it('leaves Cloudflare R2 alone', async () => {
      delete process.env.S3_ENDPOINT
      process.env.R2_ACCOUNT_ID = 'account-id'
      process.env.S3_INTERNAL_ENDPOINT = 'http://s3:9001'
      const { getR2Client, getSignedFileUrl } = await importR2Client()

      getR2Client()
      await getSignedFileUrl('user-id/file.png')

      expect(clientConfigs()).toEqual([
        expect.objectContaining({
          endpoint: 'https://account-id.r2.cloudflarestorage.com',
          forcePathStyle: false
        })
      ])
    })
  })

  describe('getObjectKeyFromSignedUrl', () => {
    it('extracts decoded keys from the configured R2 bucket', async () => {
      delete process.env.S3_ENDPOINT
      process.env.R2_ACCOUNT_ID = 'account-id'

      const { getObjectKeyFromSignedUrl } = await importR2Client()

      expect(
        getObjectKeyFromSignedUrl(
          'https://TEST-BUCKET.ACCOUNT-ID.r2.cloudflarestorage.com/user-id/chats/chat-id/my%20file.pdf?X-Amz-Signature=value'
        )
      ).toBe('user-id/chats/chat-id/my file.pdf')
    })

    it('extracts decoded keys from a path-style endpoint with a base path', async () => {
      process.env.S3_ENDPOINT = 'https://storage.example.com/s3/'

      const { getObjectKeyFromSignedUrl } = await importR2Client()

      expect(
        getObjectKeyFromSignedUrl(
          'https://storage.example.com/s3/test-bucket/user-id/my%20file.pdf?signature=value'
        )
      ).toBe('user-id/my file.pdf')
    })

    it('rejects URLs that do not identify an object in the configured bucket', async () => {
      const { getObjectKeyFromSignedUrl } = await importR2Client()

      for (const url of [
        'https://other.example.com/test-bucket/user-id/file.pdf',
        'https://r2.example.com/other-bucket/user-id/file.pdf',
        'https://r2.example.com/test-bucket/',
        'https://r2.example.com/test-bucket/bad%ZZname.pdf',
        'not a URL',
        'data:text/plain,hello'
      ]) {
        expect(getObjectKeyFromSignedUrl(url)).toBeUndefined()
      }
    })
  })

  describe('getObjectContentMd5', () => {
    it('reads the digest off a single-part ETag', async () => {
      const md5 = 'd41d8cd98f00b204e9800998ecf8427e'
      s3Mocks.send.mockResolvedValueOnce({ ETag: `"${md5}"` })

      const { getObjectContentMd5 } = await importR2Client()

      await expect(getObjectContentMd5('user-id/file.pdf')).resolves.toBe(md5)
    })

    it('refuses an ETag that is not a content digest', async () => {
      // A multipart or server-side-encrypted ETag is not the body's MD5, and
      // treating it as one would compare two unrelated strings.
      for (const etag of [
        '"d41d8cd98f00b204e9800998ecf8427e-3"',
        '"not-a-digest"',
        undefined
      ]) {
        s3Mocks.send.mockResolvedValueOnce({ ETag: etag })

        const { getObjectContentMd5 } = await importR2Client()

        await expect(
          getObjectContentMd5('user-id/file.pdf')
        ).resolves.toBeNull()
      }
    })

    it('answers null for a missing object', async () => {
      s3Mocks.send.mockRejectedValueOnce(new Error('NotFound'))

      const { getObjectContentMd5 } = await importR2Client()

      await expect(getObjectContentMd5('user-id/gone.pdf')).resolves.toBeNull()
    })
  })

  describe('signing date stability', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      s3Mocks.getSignedUrl.mockResolvedValue('https://signed.example.com/file')
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const signingDateOf = (call: number) =>
      (s3Mocks.getSignedUrl.mock.calls[call][2] as { signingDate?: Date })
        .signingDate

    it('reuses one signing date for every request inside the same window', async () => {
      const { getSignedFileUrl } = await importR2Client()

      vi.setSystemTime(new Date('2026-08-05T14:24:33.000Z'))
      await getSignedFileUrl('user-id/file.png')
      vi.setSystemTime(new Date('2026-08-05T14:29:09.000Z'))
      await getSignedFileUrl('user-id/file.png')

      // Same signing date + same key + same expiry is what makes the presigned
      // URL byte-identical across turns, so the attachment stays cached.
      expect(signingDateOf(0)).toEqual(new Date('2026-08-05T14:15:00.000Z'))
      expect(signingDateOf(1)).toEqual(signingDateOf(0))
    })

    it('advances the signing date once the window rolls over', async () => {
      const { getSignedFileUrl } = await importR2Client()

      vi.setSystemTime(new Date('2026-08-05T14:29:59.000Z'))
      await getSignedFileUrl('user-id/file.png')
      vi.setSystemTime(new Date('2026-08-05T14:30:00.000Z'))
      await getSignedFileUrl('user-id/file.png')

      expect(signingDateOf(0)).toEqual(new Date('2026-08-05T14:15:00.000Z'))
      expect(signingDateOf(1)).toEqual(new Date('2026-08-05T14:30:00.000Z'))
    })

    it('caps the window at half the expiry so a URL keeps a usable lifetime', async () => {
      process.env.R2_SIGNED_URL_EXPIRES_SECONDS = '60'

      const { getSignedFileUrl } = await importR2Client()

      vi.setSystemTime(new Date('2026-08-05T14:24:59.000Z'))
      await getSignedFileUrl('user-id/file.png')

      // 30s window, not the configured 900s: the URL signed at :24:30 is still
      // valid for 30 of its 60 seconds when handed out at :24:59.
      expect(signingDateOf(0)).toEqual(new Date('2026-08-05T14:24:30.000Z'))
    })

    it('keeps the default when the window is defined but blank', async () => {
      // Number('') is 0, which would silently turn the window off while looking
      // configured. Templated environments define variables as '' routinely.
      process.env.R2_SIGNED_URL_STABILITY_WINDOW_SECONDS = '   '

      const { getSignedFileUrl } = await importR2Client()

      vi.setSystemTime(new Date('2026-08-05T14:24:33.000Z'))
      await getSignedFileUrl('user-id/file.png')

      expect(signingDateOf(0)).toEqual(new Date('2026-08-05T14:15:00.000Z'))
    })

    it('signs with the current time when the window is disabled', async () => {
      process.env.R2_SIGNED_URL_STABILITY_WINDOW_SECONDS = '0'

      const { getSignedFileUrl } = await importR2Client()

      vi.setSystemTime(new Date('2026-08-05T14:24:33.000Z'))
      await getSignedFileUrl('user-id/file.png')

      expect(s3Mocks.getSignedUrl.mock.calls[0][2]).toEqual({ expiresIn: 3600 })
    })
  })

  it('preserves existing file URLs when no object key is available', async () => {
    const { signFilePartUrls } = await importR2Client()

    await expect(
      signFilePartUrls([
        {
          type: 'file',
          mediaType: 'image/png',
          filename: 'external.png',
          url: 'https://external.example.com/external.png'
        }
      ])
    ).resolves.toEqual([
      {
        type: 'file',
        mediaType: 'image/png',
        filename: 'external.png',
        url: 'https://external.example.com/external.png'
      }
    ])
  })

  it('derives and signs a keyless object inside the allowed prefix', async () => {
    s3Mocks.getSignedUrl.mockResolvedValue('https://signed.example.com/fresh')

    const { signFilePartUrls } = await importR2Client()

    await expect(
      signFilePartUrls(
        [
          {
            type: 'file',
            mediaType: 'application/pdf',
            filename: 'my file.pdf',
            url: 'https://r2.example.com/test-bucket/user-123/chats/chat-123/my%20file.pdf?signature=expired'
          }
        ],
        { allowedKeyPrefix: 'user-123/' }
      )
    ).resolves.toEqual([
      {
        type: 'file',
        key: 'user-123/chats/chat-123/my file.pdf',
        mediaType: 'application/pdf',
        filename: 'my file.pdf',
        url: 'https://signed.example.com/fresh'
      }
    ])
  })

  it('preserves a keyless object outside the allowed prefix', async () => {
    const part = {
      type: 'file',
      mediaType: 'image/png',
      filename: 'file.png',
      url: 'https://r2.example.com/test-bucket/other-user/file.png?signature=expired'
    }
    const { signFilePartUrls } = await importR2Client()

    await expect(
      signFilePartUrls([part], { allowedKeyPrefix: 'user-123/' })
    ).resolves.toEqual([part])
    expect(s3Mocks.getSignedUrl).not.toHaveBeenCalled()
  })

  it('does not derive a keyless object without a prefix option', async () => {
    const part = {
      type: 'file',
      mediaType: 'image/png',
      filename: 'file.png',
      url: 'https://r2.example.com/test-bucket/user-123/file.png?signature=expired'
    }
    const { signFilePartUrls } = await importR2Client()

    await expect(signFilePartUrls([part])).resolves.toEqual([part])
    expect(s3Mocks.getSignedUrl).not.toHaveBeenCalled()
  })

  it('rejects object keys outside the allowed prefix', async () => {
    const { signFilePartUrls } = await importR2Client()

    await expect(
      signFilePartUrls(
        [
          {
            type: 'file',
            key: 'other-user/chats/chat-123/file.png',
            mediaType: 'image/png',
            filename: 'file.png',
            url: ''
          }
        ],
        { allowedKeyPrefix: 'user-123/chats/chat-123/' }
      )
    ).rejects.toThrow('File object key is not allowed for this user')

    expect(s3Mocks.getSignedUrl).not.toHaveBeenCalled()
  })

  it('signs object keys inside the allowed prefix', async () => {
    s3Mocks.getSignedUrl.mockResolvedValue('https://signed.example.com/file')

    const { signFilePartUrls } = await importR2Client()

    await expect(
      signFilePartUrls(
        [
          {
            type: 'file',
            key: 'user-123/chats/chat-123/file.png',
            mediaType: 'image/png',
            filename: 'file.png',
            url: ''
          }
        ],
        { allowedKeyPrefix: 'user-123/chats/chat-123/' }
      )
    ).resolves.toEqual([
      {
        type: 'file',
        key: 'user-123/chats/chat-123/file.png',
        mediaType: 'image/png',
        filename: 'file.png',
        url: 'https://signed.example.com/file'
      }
    ])
  })

  it('derives only keyless owner objects when signing stored messages', async () => {
    s3Mocks.getSignedUrl
      .mockResolvedValueOnce('https://signed.example.com/derived')
      .mockResolvedValueOnce('https://signed.example.com/existing')

    const { signFilePartUrlsInMessages } = await importR2Client()

    await expect(
      signFilePartUrlsInMessages(
        [
          {
            parts: [
              {
                type: 'file',
                url: 'https://r2.example.com/test-bucket/user-123/file.png?signature=expired'
              },
              {
                type: 'file',
                key: 'other-user/file.png',
                url: ''
              }
            ]
          }
        ],
        { keylessKeyPrefix: 'user-123/' }
      )
    ).resolves.toEqual([
      {
        parts: [
          {
            type: 'file',
            key: 'user-123/file.png',
            url: 'https://signed.example.com/derived'
          },
          {
            type: 'file',
            key: 'other-user/file.png',
            url: 'https://signed.example.com/existing'
          }
        ]
      }
    ])
  })
})

describe('parseSignedUrlStabilityWindowSeconds', () => {
  it('falls back to the default for anything unusable', async () => {
    const { parseSignedUrlStabilityWindowSeconds } = await importR2Client()

    for (const raw of [undefined, '', '   ', 'fifteen', '-1', 'NaN']) {
      expect(parseSignedUrlStabilityWindowSeconds(raw)).toBe(900)
    }
  })

  it('turns the window off only on an explicit zero', async () => {
    const { parseSignedUrlStabilityWindowSeconds } = await importR2Client()

    expect(parseSignedUrlStabilityWindowSeconds('0')).toBe(0)
    expect(parseSignedUrlStabilityWindowSeconds(' 0 ')).toBe(0)
  })

  it('keeps a positive value from rounding down into the off switch', async () => {
    const { parseSignedUrlStabilityWindowSeconds } = await importR2Client()

    expect(parseSignedUrlStabilityWindowSeconds('0.5')).toBe(1)
    expect(parseSignedUrlStabilityWindowSeconds('300.9')).toBe(300)
  })
})
