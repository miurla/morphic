import { MockLanguageModelV3 } from 'ai/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { downloadModelFiles } from '@/lib/storage/model-download'
import { createFetchTool } from '@/lib/tools/fetch'
import { createSearchTool } from '@/lib/tools/search'
import type { Model } from '@/lib/types/models'

const mocks = vi.hoisted(() => ({
  agentOptions: undefined as Record<string, any> | undefined
}))

vi.mock('ai', async importOriginal => ({
  isStepCount: (await importOriginal<typeof import('ai')>()).isStepCount,
  tool: vi.fn(options => options),
  ToolLoopAgent: vi.fn(function (
    this: { tools: unknown },
    options: Record<string, any>
  ) {
    mocks.agentOptions = options
    this.tools = options.tools
  })
}))

vi.mock('@/lib/storage/model-download', () => ({
  downloadModelFiles: vi.fn()
}))

vi.mock('@/lib/tools/fetch', () => ({
  createFetchTool: vi.fn(() => ({}))
}))

vi.mock('@/lib/tools/question', () => ({
  createQuestionTool: vi.fn(() => ({}))
}))

vi.mock('@/lib/tools/search', () => ({
  createSearchTool: vi.fn(() => ({}))
}))

vi.mock('@/lib/tools/todo', () => ({
  createTodoTools: vi.fn(() => ({ todoWrite: {} }))
}))

vi.mock('@/lib/utils/registry', () => ({
  getModel: vi.fn(() => ({}))
}))

vi.mock('@/lib/utils/telemetry', () => ({
  isTracingEnabled: vi.fn(() => false)
}))

vi.mock('../prompts/search-mode-prompts', () => ({
  getAdaptiveModePrompt: vi.fn(() => 'Adaptive prompt'),
  QUICK_MODE_PROMPT: 'Quick prompt'
}))

import {
  createResearcher,
  RESEARCH_STEP_TOKEN_RESERVE,
  shouldDisableResearchTools
} from '../researcher'

function createModel(
  providerId: string,
  providerOptions?: Model['providerOptions']
): Model {
  return {
    id: 'model-id',
    name: 'Model',
    provider: 'Provider',
    providerId,
    providerOptions
  }
}

describe('createResearcher', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('downloads attachments itself when S3_ENDPOINT is set', () => {
    vi.stubEnv('S3_ENDPOINT', 'https://s3.example.com')

    const abortSignal = new AbortController().signal
    createResearcher({ model: 'custom:model-id', abortSignal })
    const files = [{ url: new URL('https://s3.example.com/a.png') }]
    ;(mocks.agentOptions?.experimental_download as Function)(files)

    // The SDK does not pass its own signal to a custom download
    expect(downloadModelFiles).toHaveBeenCalledExactlyOnceWith(
      files,
      abortSignal
    )
  })

  it('keeps the SDK default download without S3_ENDPOINT', () => {
    vi.stubEnv('S3_ENDPOINT', undefined)

    createResearcher({ model: 'custom:model-id' })

    expect(mocks.agentOptions).not.toHaveProperty('experimental_download')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.agentOptions = undefined
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('adds the chat ID to existing OpenAI provider options', () => {
    createResearcher({
      model: 'openai:model-id',
      modelConfig: createModel('openai', {
        openai: { reasoningEffort: 'low' },
        custom: { enabled: true }
      }),
      chatId: 'chat-id'
    })

    expect(mocks.agentOptions?.providerOptions).toEqual({
      openai: {
        reasoningEffort: 'low',
        promptCacheKey: 'chat-id'
      },
      custom: { enabled: true }
    })
  })

  it('does not add OpenAI options for another provider', () => {
    createResearcher({
      model: 'google:model-id',
      modelConfig: createModel('google', {
        google: { thinkingConfig: { thinkingBudget: 1024 } }
      }),
      chatId: 'chat-id'
    })

    expect(mocks.agentOptions?.providerOptions).toEqual({
      google: { thinkingConfig: { thinkingBudget: 1024 } }
    })
  })

  it('preserves OpenAI options when no chat ID is available', () => {
    createResearcher({
      model: 'openai:model-id',
      modelConfig: createModel('openai', {
        openai: { reasoningEffort: 'low' }
      })
    })

    expect(mocks.agentOptions?.providerOptions).toEqual({
      openai: { reasoningEffort: 'low' }
    })
  })

  it('enables automatic prompt caching for Anthropic models', () => {
    createResearcher({
      model: 'anthropic:model-id',
      modelConfig: createModel('anthropic', {
        anthropic: { sendReasoning: true }
      }),
      chatId: 'chat-id'
    })

    expect(mocks.agentOptions?.providerOptions).toEqual({
      anthropic: {
        sendReasoning: true,
        cacheControl: { type: 'ephemeral' }
      }
    })
  })

  it('shares a seeded citation label allocator between search and fetch', () => {
    createResearcher({
      model: 'openai:model-id',
      citationLabelSeed: 9
    })

    const searchOptions = vi.mocked(createSearchTool).mock.calls[0][1]
    const fetchOptions = vi.mocked(createFetchTool).mock.calls[0][0]

    expect(searchOptions?.labelAllocator).toBe(fetchOptions?.labelAllocator)
    expect(searchOptions?.labelAllocator?.reserve(1)).toBe(9)
  })
  it('places space instructions between the system prompt and the date', () => {
    createResearcher({
      model: 'openai:model-id',
      searchMode: 'quick',
      spaceInstructions: '## Space instructions\nBe brief.'
    })

    expect(mocks.agentOptions?.instructions).toMatch(
      /^Quick prompt\n\n## Space instructions\nBe brief\.\nCurrent date: /
    )
  })

  it('leaves the system prompt unchanged without space instructions', () => {
    createResearcher({ model: 'openai:model-id', searchMode: 'quick' })

    expect(mocks.agentOptions?.instructions).toMatch(
      /^Quick prompt\nCurrent date: /
    )
  })

  it('disables research tools when measured usage leaves less than one step of reserve', () => {
    expect(shouldDisableResearchTools(5_905, 10_000)).toBe(true)
    expect(shouldDisableResearchTools(5_904, 10_000)).toBe(false)
    expect(shouldDisableResearchTools(undefined, 10_000)).toBe(false)
    expect(RESEARCH_STEP_TOKEN_RESERVE).toBe(4096)
  })

  describe.each([
    { searchMode: 'quick' as const, maxSteps: 20 },
    { searchMode: 'adaptive' as const, maxSteps: 50 }
  ])('$searchMode final answer step', ({ searchMode, maxSteps }) => {
    it('allows tools before the last step and disables them on the last step', () => {
      createResearcher({ model: 'custom:unknown-model', searchMode })

      const prepareStep = mocks.agentOptions?.prepareStep
      const step = { usage: { inputTokens: 1 } }

      expect(
        prepareStep({ steps: Array(maxSteps - 2).fill(step) })
      ).toBeUndefined()
      expect(prepareStep({ steps: Array(maxSteps - 1).fill(step) })).toEqual({
        toolChoice: 'none'
      })
    })

    it('finishes a tool-calling run with text in exactly the allowed steps', async () => {
      createResearcher({ model: 'custom:unknown-model', searchMode })

      const { ToolLoopAgent, tool } =
        await vi.importActual<typeof import('ai')>('ai')
      const model = new MockLanguageModelV3({
        doGenerate: async ({ toolChoice }) => {
          const answer = toolChoice?.type === 'none'
          return {
            content: answer
              ? [{ type: 'text', text: 'Research complete.' }]
              : [
                  {
                    type: 'tool-call',
                    toolCallId: 'call-id',
                    toolName: 'fetch',
                    input: '{}'
                  }
                ],
            finishReason: {
              unified: answer ? 'stop' : 'tool-calls',
              raw: undefined
            },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 }
            },
            warnings: []
          }
        }
      })
      const agent = new ToolLoopAgent({
        model,
        tools: {
          fetch: tool({
            inputSchema: z.object({}),
            execute: async () => 'Research result'
          })
        },
        stopWhen: mocks.agentOptions?.stopWhen,
        prepareStep: mocks.agentOptions?.prepareStep
      })

      const result = await agent.generate({ prompt: 'Research a topic.' })

      expect(result.steps).toHaveLength(maxSteps)
      expect(result.text.trim()).not.toBe('')
      expect(
        result.steps.slice(0, -1).every(step => step.toolCalls.length === 1)
      ).toBe(true)
      expect(result.steps.at(-1)?.toolCalls).toHaveLength(0)
    })
  })

  it('disables tool calls near the input limit while retaining their definitions', () => {
    createResearcher({
      model: 'openai:gpt-4o-mini',
      modelConfig: { ...createModel('openai'), id: 'gpt-4o-mini' }
    })

    const prepareStep = mocks.agentOptions?.prepareStep
    expect(
      prepareStep({ steps: [{ usage: { inputTokens: 94_721 } }] })
    ).toEqual({ toolChoice: 'none' })
    expect(prepareStep({ steps: [{ usage: { inputTokens: 94_720 } }] })).toBe(
      undefined
    )
  })

  it('does not disable tools when the configured model has no known limit', () => {
    createResearcher({
      model: 'custom:unknown-model',
      modelConfig: { ...createModel('openai-compatible'), id: 'unknown-model' }
    })

    expect(
      mocks.agentOptions?.prepareStep({
        steps: [{ usage: { inputTokens: 100_000 } }]
      })
    ).toBeUndefined()
  })

  it('does not assume a limit when model configuration is missing', () => {
    createResearcher({ model: 'custom:unknown-model' })

    expect(
      mocks.agentOptions?.prepareStep({
        steps: [{ usage: { inputTokens: 100_000 } }]
      })
    ).toBeUndefined()
  })
})
