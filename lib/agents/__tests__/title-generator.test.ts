import { generateText } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getModel } from '../../utils/registry'
import { generateChatTitle } from '../title-generator'

vi.mock('ai', () => ({
  generateText: vi.fn()
}))
vi.mock('../../utils/registry', () => ({
  getModel: vi.fn()
}))
vi.mock('../../utils/telemetry', () => ({
  isTracingEnabled: vi.fn(() => false)
}))

const MODEL_ID = 'google:gemini-3.1-flash-lite'
const MESSAGE = 'What are the new features in the latest Rust release?'

function mockReply(text: string) {
  vi.mocked(generateText).mockResolvedValue({ text } as never)
}

function generateTitle(userMessageContent = MESSAGE) {
  return generateChatTitle({ userMessageContent, modelId: MODEL_ID })
}

describe('generateChatTitle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getModel).mockReturnValue({} as never)
    mockReply('Concise title')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('disables reasoning without limiting output for GPT-6 Luna', async () => {
    await expect(
      generateChatTitle({
        userMessageContent: 'Explain the latest model changes',
        modelId: 'openai:gpt-6-luna'
      })
    ).resolves.toBe('Concise title')

    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        providerOptions: {
          openai: {
            reasoningEffort: 'none'
          }
        }
      })
    )
    expect(vi.mocked(generateText).mock.calls[0][0]).not.toHaveProperty(
      'maxOutputTokens'
    )
  })

  it('does not send OpenAI options to other providers', async () => {
    await generateChatTitle({
      userMessageContent: 'Explain the latest model changes',
      modelId: 'google:gemini-3.1-flash-lite'
    })

    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        providerOptions: undefined
      })
    )
    expect(vi.mocked(generateText).mock.calls[0][0]).not.toHaveProperty(
      'maxOutputTokens'
    )
  })

  it('asks for the title around the first message, not for the message alone', async () => {
    await generateTitle()

    const { prompt } = vi.mocked(generateText).mock.calls[0][0]

    expect(prompt).not.toBe(MESSAGE)
    expect(prompt).toMatch(/^Create a short title/)
    expect(prompt).toContain('in the same language as the message')
    expect(prompt).toContain(`<message>\n${MESSAGE}\n</message>`)
  })

  it('removes the surrounding quotes from the reply', async () => {
    mockReply('  "Concise title"\n')

    await expect(generateTitle()).resolves.toBe('Concise title')
  })

  it('keeps a one-line reply of at most 75 characters', async () => {
    const title = 'x'.repeat(75)
    mockReply(title)

    await expect(generateTitle()).resolves.toBe(title)
  })

  it('uses the start of the message when the model answers it instead', async () => {
    mockReply(
      "I don't have real-time access to the web, and my training data has a cutoff, so I can't confirm what the absolute latest Rust release is.\n\nYou could check the official Rust blog instead."
    )

    await expect(generateTitle()).resolves.toBe(MESSAGE)
  })

  it('uses the start of the message when the reply is longer than a title', async () => {
    mockReply('x'.repeat(76))

    await expect(generateTitle()).resolves.toBe(MESSAGE)
  })

  it('cuts the start of a long message at 75 characters', async () => {
    mockReply('')

    await expect(generateTitle('y'.repeat(100))).resolves.toBe('y'.repeat(75))
  })

  it('uses one line of a multi-line message as the fallback title', async () => {
    mockReply('First line of the answer\n\nSecond line of the answer')

    await expect(
      generateTitle('Plan a trip\nto Kyoto\nin spring')
    ).resolves.toBe('Plan a trip to Kyoto in spring')
  })

  it('does not call the model when the message has no text', async () => {
    await expect(generateTitle(' \n ')).resolves.toBe('New Chat')

    expect(generateText).not.toHaveBeenCalled()
  })

  it('uses the start of the message when the call fails', async () => {
    vi.mocked(generateText).mockRejectedValue(new Error('Provider down'))

    await expect(generateTitle()).resolves.toBe(MESSAGE)
  })
})
