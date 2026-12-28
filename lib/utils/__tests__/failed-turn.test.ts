import { DownloadError, type UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'

import { addFailedModelId, mayBeAttachmentFailure } from '../failed-turn'

const text: UIMessage = {
  id: 'text',
  role: 'user',
  parts: [{ type: 'text', text: 'hello' }]
}
const file: UIMessage = {
  id: 'file',
  role: 'user',
  parts: [
    {
      type: 'file',
      mediaType: 'application/pdf',
      url: 'https://uploads.example.com/a.pdf'
    }
  ]
}

describe('mayBeAttachmentFailure', () => {
  it('counts a failure in a chat with a file, on any turn', () => {
    const error = new Error('Failed to tokenize input messages')

    expect(mayBeAttachmentFailure([file], error)).toBe(true)
    expect(mayBeAttachmentFailure([file, text], error)).toBe(true)
    expect(mayBeAttachmentFailure([text], error)).toBe(false)
  })

  it('does not count a rate limit', () => {
    const error = Object.assign(new Error('Too Many Requests'), {
      statusCode: 429
    })

    expect(mayBeAttachmentFailure([file], error)).toBe(false)
  })

  it('does not count storage that could not be read, unless the file is gone', () => {
    const url = 'https://uploads.example.com/a.pdf'
    const failure = (options: { statusCode?: number; cause?: unknown }) =>
      mayBeAttachmentFailure([file], new DownloadError({ url, ...options }))

    expect(failure({ cause: new Error('getaddrinfo ENOTFOUND') })).toBe(false)
    expect(failure({ statusCode: 403 })).toBe(false)
    expect(failure({ statusCode: 503 })).toBe(false)
    expect(failure({ statusCode: 404 })).toBe(true)
    expect(failure({ statusCode: 410 })).toBe(true)
  })
})

describe('addFailedModelId', () => {
  it('adds each model once and keeps the other metadata', () => {
    const once = addFailedModelId({ createdAt: 'now' }, 'a')

    expect(once).toEqual({ createdAt: 'now', failedModelIds: ['a'] })
    expect(addFailedModelId(once, 'a')).toEqual(once)
    expect(addFailedModelId(once, 'b').failedModelIds).toEqual(['a', 'b'])
    expect(addFailedModelId(null, 'a')).toEqual({ failedModelIds: ['a'] })
  })
})
