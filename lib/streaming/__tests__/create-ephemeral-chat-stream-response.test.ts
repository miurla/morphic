import { convertToModelMessages } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  stream: vi.fn(),
  span: {
    traceId: 'trace-id',
    update: vi.fn(),
    end: vi.fn()
  },
  forceFlush: vi.fn(),
  finishPromise: Promise.resolve(),
  serializedError: undefined as string | undefined,
  shouldTruncateMessages: vi.fn(() => false)
}))

vi.mock('ai', () => ({
  consumeStream: vi.fn(),
  convertToModelMessages: vi.fn(async () => []),
  smoothStream: vi.fn()
}))

vi.mock('@langfuse/tracing', () => ({
  propagateAttributes: vi.fn((_attributes: unknown, callback: () => unknown) =>
    callback()
  ),
  startActiveObservation: vi.fn(
    (_name: string, callback: (span: typeof mocks.span) => unknown) =>
      callback(mocks.span)
  )
}))

vi.mock('@/instrumentation', () => ({
  langfuseSpanProcessor: {
    forceFlush: mocks.forceFlush
  }
}))

vi.mock('@/lib/agents/researcher', () => ({
  researcher: vi.fn(() => ({ stream: mocks.stream }))
}))

vi.mock('@/lib/utils/context-window', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/utils/context-window')>()),
  shouldTruncateMessages: mocks.shouldTruncateMessages
}))

vi.mock('@/lib/utils/telemetry', () => ({
  isTracingEnabled: vi.fn(() => true)
}))

vi.mock('@/lib/utils/usage-logging', () => ({
  isUsageLogging: vi.fn(() => false),
  logUsage: vi.fn()
}))

import { researcher } from '@/lib/agents/researcher'
import { serializeToolFailure, ToolFailureError } from '@/lib/errors/tool-error'
import { createEphemeralChatStreamResponse } from '@/lib/streaming/create-ephemeral-chat-stream-response'
import { describeStreamError } from '@/lib/streaming/helpers/describe-stream-error'
import { EMPTY_RESPONSE_STATUS_MESSAGE } from '@/lib/streaming/helpers/is-empty-response'

type StreamOptions = {
  onError: (event: { error: unknown }) => void
}

type UIMessageStreamResponseOptions = {
  onError: (error: unknown) => string
  onEnd: (event: {
    responseMessage: {
      id: string
      role: 'assistant'
      parts: Array<{ type: string; text?: string }>
    }
    isAborted: boolean
  }) => Promise<void>
}

function createFakeResult({
  toolError,
  parts = [{ type: 'text', text: 'Answer' }],
  isAborted = false
}: {
  toolError?: unknown
  parts?: Array<{ type: string; text?: string }>
  isAborted?: boolean
} = {}) {
  return {
    consumeStream: vi.fn(),
    toUIMessageStreamResponse: vi.fn(
      (options: UIMessageStreamResponseOptions) => {
        if (toolError) {
          mocks.serializedError = options.onError(toolError)
        }
        mocks.finishPromise = options.onEnd({
          responseMessage: {
            id: 'response-id',
            role: 'assistant',
            parts
          },
          isAborted
        })
        return new Response()
      }
    )
  }
}

function createAbortedSignal(): AbortSignal {
  const controller = new AbortController()
  controller.abort()

  return controller.signal
}

function createConfig(abortSignal: AbortSignal = new AbortController().signal) {
  return {
    messages: [
      {
        id: 'message-id',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'hello' }]
      }
    ],
    model: { providerId: 'openai', id: 'gpt-4o-mini' } as any,
    chatId: 'chat-id',
    abortSignal,
    searchMode: 'quick' as const
  }
}

function createConfigWithParts(parts: unknown[]) {
  const config = createConfig()

  return {
    ...config,
    messages: [
      {
        ...config.messages[0],
        parts: parts as (typeof config.messages)[0]['parts']
      }
    ]
  }
}

describe('createEphemeralChatStreamResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.finishPromise = Promise.resolve()
    mocks.serializedError = undefined
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('passes the chat ID to the researcher', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    expect(researcher).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: 'chat-id',
        citationLabelSeed: 1
      })
    )
  })

  it('seeds citation labels from the submitted persisted history', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())
    const config = createConfig()
    const labelledHistory = {
      id: 'assistant-history',
      role: 'assistant' as const,
      parts: [
        {
          type: 'tool-search',
          toolCallId: 'call_history',
          state: 'output-available',
          output: {
            results: [
              {
                label: 'S11',
                title: 'History',
                url: 'https://example.com/history',
                content: 'Evidence'
              }
            ]
          }
        },
        { type: 'text', text: 'Earlier answer. [1](#S11)' }
      ]
    }

    await createEphemeralChatStreamResponse({
      ...config,
      messages: [labelledHistory as any, ...config.messages]
    })
    await mocks.finishPromise

    expect(researcher).toHaveBeenCalledWith(
      expect.objectContaining({ citationLabelSeed: 12 })
    )
  })

  it('returns 400 when messages are missing', async () => {
    const response = await createEphemeralChatStreamResponse({
      ...createConfig(),
      messages: []
    })

    expect(response.status).toBe(400)
    const text = await response.text()
    expect(text).toBe('messages are required')
  })

  it('does not mark the span as failed for a tool error', async () => {
    const toolError = new ToolFailureError(
      'fetch',
      new Error('HTTP 403: Forbidden')
    )
    mocks.stream.mockResolvedValue(createFakeResult({ toolError }))

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    expect(mocks.serializedError).toBe(serializeToolFailure(toolError))
    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'hello',
      output: 'Answer'
    })
    expect(mocks.span.end).toHaveBeenCalledOnce()
    expect(mocks.forceFlush).toHaveBeenCalledOnce()
  })

  it('attaches shape metadata for an unclassified stream error', async () => {
    const streamError = Object.assign(new Error('stream failed'), {
      name: 'StreamFailure',
      code: 'STREAM_CODE'
    })
    mocks.stream.mockImplementation(async (options: StreamOptions) => {
      options.onError({ error: streamError })
      return createFakeResult()
    })

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'ERROR',
        statusMessage: describeStreamError(streamError),
        metadata: {
          streamErrorPhase: 'generation',
          streamErrorShape: {
            name: 'StreamFailure',
            code: 'STREAM_CODE'
          }
        }
      })
    )
    expect(mocks.span.end).toHaveBeenCalledOnce()
    expect(mocks.forceFlush).toHaveBeenCalledOnce()
  })

  it('records the preparation stage when message conversion fails', async () => {
    const convertError = new TypeError('private failure detail')
    vi.mocked(convertToModelMessages).mockRejectedValueOnce(convertError)

    await createEphemeralChatStreamResponse(createConfig())

    expect(mocks.span.update).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'ERROR',
        statusMessage: describeStreamError(convertError),
        metadata: {
          streamErrorPhase: 'preparation',
          streamErrorStage: 'convert-messages',
          streamErrorShape: { name: 'TypeError' }
        }
      })
    )
    expect(mocks.stream).not.toHaveBeenCalled()
  })

  it('keeps the carried context and the failure metadata on one update', async () => {
    const streamError = new Error('stream failed')
    mocks.stream.mockImplementation(async (options: StreamOptions) => {
      options.onError({ error: streamError })
      return createFakeResult()
    })

    await createEphemeralChatStreamResponse(
      createConfigWithParts([
        { type: 'data-pastedContent', data: { text: 'ab' } }
      ])
    )
    await mocks.finishPromise

    const update = mocks.span.update.mock.calls.at(-1)?.[0]
    expect(update).toMatchObject({
      level: 'ERROR',
      metadata: {
        carriedContext: { pastedChars: 2 },
        streamErrorPhase: 'generation'
      }
    })
  })

  it('flags a turn whose converted history hit the context window', async () => {
    mocks.shouldTruncateMessages.mockReturnValueOnce(true)
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(
      createConfigWithParts([
        { type: 'data-pastedContent', data: { text: 'ab' } }
      ])
    )
    await mocks.finishPromise

    const update = mocks.span.update.mock.calls.at(-1)?.[0]
    expect(update).toMatchObject({
      metadata: {
        carriedContext: { pastedChars: 2 },
        contextWindowTruncated: true
      }
    })
  })

  it('omits the output when the answer is only whitespace', async () => {
    mocks.stream.mockResolvedValue(
      createFakeResult({ parts: [{ type: 'text', text: '   \n' }] })
    )

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    const update = mocks.span.update.mock.calls.at(-1)?.[0]
    expect(update).toMatchObject({ input: 'hello', level: 'ERROR' })
    expect(update).not.toHaveProperty('output')
  })

  it('omits the output when the stream failed after partial text', async () => {
    const streamError = new Error('upstream stopped')
    streamError.name = 'AbortError'
    mocks.stream.mockImplementation(async (options: StreamOptions) => {
      options.onError({ error: streamError })
      return createFakeResult({
        parts: [{ type: 'text', text: 'Partial ans' }]
      })
    })

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    const update = mocks.span.update.mock.calls.at(-1)?.[0]
    expect(update).toMatchObject({ input: 'hello', level: 'ERROR' })
    expect(update).not.toHaveProperty('output')
  })

  it('does not mark the span as failed for an aborted stream error', async () => {
    const streamError = new Error('request stopped')
    streamError.name = 'AbortError'
    mocks.stream.mockImplementation(async (options: StreamOptions) => {
      options.onError({ error: streamError })
      return createFakeResult({ isAborted: true })
    })

    await createEphemeralChatStreamResponse(createConfig(createAbortedSignal()))
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({ input: 'hello' })
    expect(mocks.span.end).toHaveBeenCalledOnce()
    expect(mocks.forceFlush).toHaveBeenCalledOnce()
  })

  it('marks the span as failed for an empty response', async () => {
    mocks.stream.mockResolvedValue(createFakeResult({ parts: [] }))

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'hello',
      level: 'ERROR',
      statusMessage: EMPTY_RESPONSE_STATUS_MESSAGE
    })
  })

  it('does not mark the span as failed for a response with text', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(createConfig(createAbortedSignal()))
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'hello',
      output: 'Answer'
    })
  })

  it('keeps the input and omits the output for an aborted turn', async () => {
    mocks.stream.mockResolvedValue(
      createFakeResult({ parts: [], isAborted: true })
    )

    await createEphemeralChatStreamResponse(createConfig(createAbortedSignal()))
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({ input: 'hello' })
  })

  it('takes the input from the last user message of the history', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse({
      ...createConfig(),
      messages: [
        {
          id: 'first-user',
          role: 'user' as const,
          parts: [{ type: 'text' as const, text: 'first question' }]
        },
        {
          id: 'first-assistant',
          role: 'assistant' as const,
          parts: [{ type: 'text' as const, text: 'first answer' }]
        },
        {
          id: 'second-user',
          role: 'user' as const,
          parts: [{ type: 'text' as const, text: 'second question' }]
        }
      ]
    })
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'second question',
      output: 'Answer'
    })
  })

  it('describes a file-only turn on the root span input', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(
      createConfigWithParts([
        {
          type: 'file',
          filename: 'report.pdf',
          mediaType: 'application/pdf',
          url: 'https://example.com/report.pdf'
        }
      ])
    )
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: '"report.pdf" (application/pdf)',
      output: 'Answer',
      metadata: {
        carriedContext: { attachments: 1, attachmentTokens: 50_000 }
      }
    })
  })

  it('describes a pasted-content-only turn without its content', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(
      createConfigWithParts([
        { type: 'data-pastedContent', data: { text: 'secret'.repeat(100) } }
      ])
    )
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'pasted content (600 characters)',
      output: 'Answer',
      metadata: { carriedContext: { pastedChars: 600 } }
    })
    expect(JSON.stringify(mocks.span.update.mock.calls)).not.toContain('secret')
  })

  it('keeps the URL of a URL-card-only turn', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(
      createConfigWithParts([
        { type: 'data-sourceUrl', data: { url: 'https://example.com/a' } }
      ])
    )
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'URL card: https://example.com/a',
      output: 'Answer'
    })
  })

  it('describes both a file and pasted content on the same turn', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(
      createConfigWithParts([
        {
          type: 'file',
          filename: 'notes.txt',
          mediaType: 'text/plain',
          url: 'https://example.com/notes.txt'
        },
        { type: 'data-pastedContent', data: { text: 'ab' } }
      ])
    )
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({
      input: '"notes.txt" (text/plain), pasted content (2 characters)',
      output: 'Answer',
      metadata: {
        carriedContext: {
          attachments: 1,
          attachmentTokens: 50_000,
          pastedChars: 2
        }
      }
    })
  })

  it('leaves the input unset for a turn with no parts', async () => {
    mocks.stream.mockResolvedValue(createFakeResult())

    await createEphemeralChatStreamResponse(createConfigWithParts([]))
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledWith({ output: 'Answer' })
  })

  it('preserves the stream error when the response is empty', async () => {
    const streamError = new Error('stream failed')
    mocks.stream.mockImplementation(async (options: StreamOptions) => {
      options.onError({ error: streamError })
      return createFakeResult({ parts: [] })
    })

    await createEphemeralChatStreamResponse(createConfig())
    await mocks.finishPromise

    expect(mocks.span.update).toHaveBeenCalledOnce()
    expect(mocks.span.update).toHaveBeenCalledWith({
      input: 'hello',
      level: 'ERROR',
      statusMessage: describeStreamError(streamError),
      metadata: {
        streamErrorPhase: 'generation',
        streamErrorShape: { name: 'Error' }
      }
    })
  })

  it('does not send attachments the model cannot read', async () => {
    vi.stubEnv('OPENAI_COMPATIBLE_ATTACHMENT_TYPES', 'image')
    mocks.stream.mockResolvedValue(createFakeResult())
    const messages = [
      {
        id: 'message-id',
        role: 'user' as const,
        parts: [
          {
            type: 'file' as const,
            mediaType: 'application/pdf',
            filename: 'report.pdf',
            url: 'https://files.example/report.pdf'
          }
        ]
      }
    ]

    await createEphemeralChatStreamResponse({
      ...createConfig(),
      messages,
      model: { providerId: 'openai-compatible', id: 'a' } as any
    })
    await mocks.finishPromise
    vi.unstubAllEnvs()

    expect(vi.mocked(convertToModelMessages).mock.lastCall?.[0]).toEqual([
      expect.objectContaining({
        parts: [
          {
            type: 'text',
            text: expect.stringContaining('Attachment not included')
          }
        ]
      })
    ])
  })
})
