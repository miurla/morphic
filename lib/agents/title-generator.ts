import { generateText } from 'ai'

import { getModel } from '../utils/registry'
import { isTracingEnabled } from '../utils/telemetry'

interface GenerateChatTitleParams {
  userMessageContent: string
  modelId: string
  abortSignal?: AbortSignal
}

// A title is a single line of at most this many characters. The fallback title
// is the start of the user's message, on one line and cut at the same length.
const MAX_TITLE_LENGTH = 75
const DEFAULT_TITLE = 'New Chat'

// The request is stated in the prompt as well as in the system message. Sent
// on its own, the user's message gets answered by a model that pays no
// attention to the system message, and carried out when it is an instruction.
// The language is named so that the instruction being in English does not make
// the title English for a chat in another language.
const TITLE_REQUEST =
  'Create a short title for a chat that begins with the following message. Reply with the title only, in the same language as the message.'

function getTitleProviderOptions(modelId: string) {
  if (modelId === 'openai:gpt-5.6-luna' || modelId === 'openai:gpt-6-luna') {
    return {
      openai: {
        reasoningEffort: 'none' as const
      }
    }
  }

  return undefined
}

function getFallbackTitle(userMessageContent: string): string {
  // One line, as the sidebar shows it: a title search for the visible phrase
  // has to find a message that was written over several lines.
  return (
    userMessageContent
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, MAX_TITLE_LENGTH)
      .trim() || DEFAULT_TITLE
  )
}

/**
 * Reduces the model's reply to a title, or returns null when the reply is not
 * one. A model that answers the user's message instead of titling the chat
 * writes several lines, or one line longer than any title.
 */
function getReplyTitle(generatedTitle: string): string | null {
  // Remove any surrounding quotes that the model might have added
  const title = generatedTitle
    .trim()
    .replace(/^[\"']|[\"']$/g, '')
    .trim()

  if (!title || title.length > MAX_TITLE_LENGTH || /[\r\n]/.test(title)) {
    return null
  }

  return title
}

/**
 * Generates a concise chat title using an LLM.
 * @param userMessageContent The content of the user's first message.
 * @param model The language model instance to use for generation.
 * @returns A promise that resolves to the generated title string.
 */
export async function generateChatTitle({
  userMessageContent,
  modelId,
  abortSignal
}: GenerateChatTitleParams): Promise<string> {
  const fallbackTitle = getFallbackTitle(userMessageContent)

  // A message with no text, such as an attachment on its own, has nothing to
  // title. Sent to the model as an empty prompt, it only draws a question.
  if (!userMessageContent.trim()) {
    return fallbackTitle
  }

  try {
    const systemPrompt = `System: You are an AI assistant specialized in creating very short, concise, and informative titles for chat conversations based on the user's first message. The title should ideally be 3-5 words long, and no more than 10 words. Only output the title itself, with no prefixes, labels, or quotation marks.`

    const { text: generatedTitle } = await generateText({
      model: getModel(modelId),
      instructions: systemPrompt,
      prompt: `${TITLE_REQUEST}\n\n<message>\n${userMessageContent}\n</message>`,
      abortSignal,
      providerOptions: getTitleProviderOptions(modelId),
      runtimeContext: {
        modelId,
        agentType: 'title-generator',
        promptLength: userMessageContent.length
      },
      // Spans join the parent Langfuse trace via OTel context propagation
      telemetry: {
        isEnabled: isTracingEnabled(),
        functionId: 'title-generation',
        includeRuntimeContext: {
          modelId: true,
          agentType: true,
          promptLength: true
        }
      }
    })

    const title = getReplyTitle(generatedTitle)

    // An empty reply, or one that answers the message, is not a title.
    if (!title) {
      console.warn('LLM reply is not a usable title, using fallback.')
      return fallbackTitle
    }

    return title
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'ResponseAborted')
    ) {
      if (process.env.NODE_ENV === 'development') {
        console.info('Title generation aborted; using fallback title.')
      }
    } else {
      console.error('Error generating chat title with LLM:', error)
    }
    // If LLM generation fails or is aborted, return the fallback title.
    return fallbackTitle
  }
}
