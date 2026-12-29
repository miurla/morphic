import { APICallError, DownloadError, RetryError, type UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'

import { addTurnFailure, describeTurnFailure } from '../failed-turn'

const MODEL = 'openai:model'
const text: UIMessage = {
  id: 'text',
  role: 'user',
  parts: [{ type: 'text', text: 'hello' }]
}
const withFile = (part: object): UIMessage => ({
  id: 'file',
  role: 'user',
  parts: [
    {
      type: 'file',
      mediaType: 'application/pdf',
      url: 'https://uploads.example.com/a.pdf',
      ...part
    }
  ]
})

describe('describeTurnFailure', () => {
  it('counts a failure against the model in a chat with a file, on any turn', () => {
    const error = new Error('Failed to tokenize input messages')
    const failure = { failedModelIds: [MODEL] }

    expect(describeTurnFailure([withFile({})], MODEL, error)).toEqual(failure)
    expect(describeTurnFailure([withFile({}), text], MODEL, error)).toEqual(
      failure
    )
    expect(describeTurnFailure([text], MODEL, error)).toBeNull()
  })

  it('does not count a rate limit', () => {
    const error = Object.assign(new Error('Too Many Requests'), {
      statusCode: 429
    })

    expect(describeTurnFailure([withFile({})], MODEL, error)).toBeNull()
  })

  describe('with an error from the provider', () => {
    const failure = (statusCode: number, message: string, retried = false) => {
      const error = new APICallError({
        message,
        statusCode,
        url: 'https://provider.example.com/v1',
        requestBodyValues: {}
      })
      return describeTurnFailure(
        [withFile({})],
        MODEL,
        retried
          ? new RetryError({
              message: `Failed after 3 attempts. Last error: ${message}`,
              reason: 'maxRetriesExceeded',
              errors: [error]
            })
          : error
      )
    }

    it.each([
      [503, 'No capacity'],
      [529, 'Overloaded'],
      [401, 'Unauthorized'],
      [400, 'Incorrect API key provided'],
      [402, 'Insufficient credits'],
      [429, 'Slow down']
    ])('does not count a %s: %s', (statusCode, message) => {
      expect(failure(statusCode, message)).toBeNull()
      expect(failure(statusCode, message, true)).toBeNull()
    })

    it.each([
      [400, 'Invalid file type'],
      [500, 'Internal Server Error']
    ])('counts a %s: %s', (statusCode, message) => {
      const counted = { failedModelIds: [MODEL] }

      expect(failure(statusCode, message)).toEqual(counted)
      expect(failure(statusCode, message, true)).toEqual(counted)
    })
  })

  it('does not count storage that could not be read', () => {
    const url = 'https://uploads.example.com/a.pdf'
    const failure = (options: { statusCode?: number; cause?: unknown }) =>
      describeTurnFailure(
        [withFile({})],
        MODEL,
        new DownloadError({ url, ...options })
      )

    expect(failure({ cause: new Error('getaddrinfo ENOTFOUND') })).toBeNull()
    expect(failure({ statusCode: 403 })).toBeNull()
    expect(failure({ statusCode: 503 })).toBeNull()
  })

  it.each([404, 410])('names the file a %s is about', statusCode => {
    const messages = [
      withFile({ key: 'user/other.pdf' }),
      // The SDK reports the URL as normalized by the platform
      withFile({
        key: 'user/b c.pdf',
        url: 'https://uploads.example.com/b c.pdf'
      }),
      withFile({ key: 'user/unsigned.pdf', url: '' }),
      withFile({ url: 'https://example.com/no-key.pdf' })
    ]
    const missing = (url: string) =>
      describeTurnFailure(
        messages,
        MODEL,
        new DownloadError({ url, statusCode })
      )

    expect(missing('https://uploads.example.com/b%20c.pdf')).toEqual({
      missingFiles: ['user/b c.pdf']
    })
    expect(missing('https://example.com/no-key.pdf')).toEqual({
      missingFiles: ['https://example.com/no-key.pdf']
    })
    expect(missing('https://example.com/unknown.pdf')).toBeNull()
  })
})

describe('addTurnFailure', () => {
  it('adds to the known failures, once each, and keeps the other metadata', () => {
    const once = addTurnFailure(
      { createdAt: 'now' },
      { failedModelIds: ['a'], missingFiles: ['x'] }
    )

    expect(once).toEqual({
      createdAt: 'now',
      failedModelIds: ['a'],
      missingFiles: ['x']
    })
    expect(
      addTurnFailure(once, { failedModelIds: ['a', 'b'], missingFiles: ['x'] })
    ).toEqual({ ...once, failedModelIds: ['a', 'b'] })
    expect(addTurnFailure(null, { missingFiles: ['x'] })).toEqual({
      missingFiles: ['x']
    })
  })
})
