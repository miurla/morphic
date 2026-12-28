import { isStepCount, tool, ToolLoopAgent } from 'ai'

import type { DraftVersion } from '@/lib/draft/draft'
import type {
  ResearcherRuntimeContext,
  ResearcherTools
} from '@/lib/types/agent'
import { type Model } from '@/lib/types/models'

import { downloadModelFiles } from '../storage/model-download'
import { createDraftTools } from '../tools/draft'
import { createFetchTool } from '../tools/fetch'
import { createQuestionTool } from '../tools/question'
import { createSearchTool } from '../tools/search'
import { createTodoTools } from '../tools/todo'
import { SearchMode } from '../types/search'
import { createCitationLabelAllocator } from '../utils/citation'
import { getKnownMaxAllowedTokens } from '../utils/context-window'
import { getModel } from '../utils/registry'
import { isTracingEnabled } from '../utils/telemetry'

import {
  getAdaptiveModePrompt,
  QUICK_MODE_PROMPT
} from './prompts/search-mode-prompts'

export const RESEARCH_STEP_TOKEN_RESERVE = 4096

export function shouldDisableResearchTools(
  inputTokens: number | undefined,
  maxInputTokens: number,
  reserveTokens = RESEARCH_STEP_TOKEN_RESERVE
): boolean {
  return (
    inputTokens !== undefined && maxInputTokens - inputTokens < reserveTokens
  )
}

// Enhanced wrapper function with better type safety and streaming support
function wrapSearchToolForQuickMode<
  T extends ReturnType<typeof createSearchTool>
>(originalTool: T): T {
  return tool({
    description: originalTool.description,
    inputSchema: originalTool.inputSchema,
    // Preserve the original tool's model-output trimming (strips the duplicated
    // citationMap / UI-only images) so quick mode gets the same payload savings.
    toModelOutput: originalTool.toModelOutput,
    async *execute(params, context) {
      const executeFunc = originalTool.execute
      if (!executeFunc) {
        throw new Error('Search tool execute function is not defined')
      }

      // Force optimized type for quick mode
      const modifiedParams = {
        ...params,
        type: 'optimized' as const
      }

      // Execute the original tool and pass through all yielded values
      const result = executeFunc(modifiedParams, context)

      // Handle AsyncIterable (streaming) case
      if (
        result &&
        typeof result === 'object' &&
        Symbol.asyncIterator in result
      ) {
        for await (const chunk of result) {
          yield chunk
        }
      } else {
        // Fallback for non-streaming (shouldn't happen with new implementation)
        const finalResult = await result
        yield finalResult || {
          state: 'complete' as const,
          results: [],
          images: [],
          query: params.query,
          number_of_results: 0
        }
      }
    }
  }) as T
}

// Enhanced researcher function with improved type safety using ToolLoopAgent
// Note: abortSignal should be passed to agent.stream() or agent.generate() calls, not to the agent constructor.
// The one taken here only reaches attachment downloads, which the SDK leaves out.
export function createResearcher({
  model,
  modelConfig,
  chatId,
  searchMode = 'adaptive',
  citationLabelSeed,
  currentDraft = null,
  alternativesOnly = false,
  spaceInstructions = '',
  abortSignal
}: {
  model: string
  modelConfig?: Model
  chatId?: string
  searchMode?: SearchMode
  citationLabelSeed?: number
  currentDraft?: DraftVersion | null
  alternativesOnly?: boolean
  spaceInstructions?: string
  abortSignal?: AbortSignal
}) {
  try {
    // Date only: a second-precision timestamp sits at the head of the prompt
    // prefix and changes on every request, which alone voids the prompt cache.
    const currentDate = new Date().toLocaleDateString()

    // Create model-specific tools with proper typing
    const labelAllocator = createCitationLabelAllocator(citationLabelSeed)
    const originalSearchTool = createSearchTool(model, {
      labelAllocator
    })
    const fetchTool = createFetchTool({ labelAllocator })
    const askQuestionTool = createQuestionTool(model)
    const todoTools = createTodoTools()
    const draftTools = createDraftTools(currentDraft, alternativesOnly)

    let systemPrompt: string
    let activeToolsList: (keyof ResearcherTools)[] = []
    let maxSteps: number
    let searchTool = originalSearchTool

    // Configure based on search mode
    switch (searchMode) {
      case 'quick':
        console.log(
          '[Researcher] Quick mode: maxSteps=20, tools=[search, fetch, editDraft]'
        )
        systemPrompt = QUICK_MODE_PROMPT
        activeToolsList = ['search', 'fetch', 'editDraft']
        maxSteps = 20
        searchTool = wrapSearchToolForQuickMode(originalSearchTool)
        break

      case 'adaptive':
      default:
        systemPrompt = getAdaptiveModePrompt()
        activeToolsList = ['search', 'fetch', 'todoWrite', 'editDraft']
        console.log(
          `[Researcher] Adaptive mode: maxSteps=50, tools=[${activeToolsList.join(', ')}]`
        )
        maxSteps = 50
        searchTool = originalSearchTool
        break
    }

    // Build tools object with proper typing
    const tools: ResearcherTools = {
      search: searchTool,
      fetch: fetchTool,
      askQuestion: askQuestionTool,
      ...todoTools,
      ...draftTools
    } as ResearcherTools

    const providerOptions =
      modelConfig?.providerId === 'openai' && chatId
        ? {
            ...modelConfig.providerOptions,
            openai: {
              ...modelConfig.providerOptions?.openai,
              promptCacheKey: chatId
            }
          }
        : modelConfig?.providerId === 'anthropic'
          ? {
              ...modelConfig.providerOptions,
              anthropic: {
                ...modelConfig.providerOptions?.anthropic,
                cacheControl: { type: 'ephemeral' }
              }
            }
          : modelConfig?.providerOptions

    // Create ToolLoopAgent with all configuration
    const agent = new ToolLoopAgent({
      model: getModel(model),
      instructions: `${systemPrompt}${spaceInstructions ? `\n\n${spaceInstructions}` : ''}\nCurrent date: ${currentDate}`,
      tools,
      activeTools: activeToolsList,
      stopWhen: isStepCount(maxSteps),
      prepareStep: ({ steps }) => {
        const inputTokens = steps.at(-1)?.usage.inputTokens
        const maxInputTokens = modelConfig
          ? getKnownMaxAllowedTokens(modelConfig)
          : undefined

        if (
          steps.length >= maxSteps - 1 ||
          (maxInputTokens !== undefined &&
            shouldDisableResearchTools(inputTokens, maxInputTokens))
        ) {
          // Reserve room to answer while retaining tool definitions for caching.
          return { toolChoice: 'none' }
        }
        return undefined
      },
      ...(providerOptions && { providerOptions }),
      // Left out otherwise, so the SDK keeps its default.
      ...(process.env.S3_ENDPOINT && {
        experimental_download: (
          files: Parameters<typeof downloadModelFiles>[0]
        ) => downloadModelFiles(files, abortSignal)
      }),
      runtimeContext: {
        modelId: model,
        agentType: 'researcher',
        searchMode
      } satisfies ResearcherRuntimeContext,
      // Spans join the parent Langfuse trace via OTel context propagation
      telemetry: {
        isEnabled: isTracingEnabled(),
        functionId: 'research-agent',
        includeRuntimeContext: {
          modelId: true,
          agentType: true,
          searchMode: true
        }
      }
    })

    return agent
  } catch (error) {
    console.error('Error in createResearcher:', error)
    throw error
  }
}

// Helper function to access agent tools
export function getResearcherTools(
  agent: ToolLoopAgent<never, ResearcherTools, ResearcherRuntimeContext>
): ResearcherTools {
  return agent.tools
}

// Export the legacy function name for backward compatibility
export const researcher = createResearcher
