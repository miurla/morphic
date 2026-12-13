import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFetchTool } from '@/lib/tools/fetch'
import { createSearchTool } from '@/lib/tools/search'
import type { Model } from '@/lib/types/models'

const mocks = vi.hoisted(() => ({
  agentOptions: undefined as Record<string, any> | undefined
}))

vi.mock('ai', () => ({
  isStepCount: vi.fn(),
  tool: vi.fn(options => options),
  ToolLoopAgent: vi.fn(function (
    this: { tools: unknown },
    options: Record<string, any>
  ) {
    mocks.agentOptions = options
    this.tools = options.tools
  })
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

  it('removes tools on the next step when measured usage is near the input limit', () => {
    createResearcher({ model: 'openai:model-id' })

    const prepareStep = mocks.agentOptions?.prepareStep
    expect(
      prepareStep({ steps: [{ usage: { inputTokens: 12_289 } }] })
    ).toEqual({ activeTools: [] })
    expect(prepareStep({ steps: [{ usage: { inputTokens: 12_288 } }] })).toBe(
      undefined
    )
  })
})
