import type { UIMessage } from 'ai'

import { addFailedModelToMessage } from '@/lib/db/actions'

import type { StreamContext } from './types'

/**
 * Saves on the user message of a turn that the model failed to answer it.
 */
export async function recordFailedTurn(
  context: Pick<
    StreamContext,
    'chatId' | 'userId' | 'modelId' | 'pendingInitialSave'
  >,
  messages: UIMessage[]
): Promise<void> {
  const userMessage = messages.findLast(message => message.role === 'user')
  if (!userMessage) return

  try {
    // The first message of a new chat is saved in the background
    await context.pendingInitialSave
    await addFailedModelToMessage(
      {
        chatId: context.chatId,
        messageId: userMessage.id,
        modelId: context.modelId
      },
      context.userId
    )
  } catch (error) {
    // The turn has already failed, so this must not hide its error
    console.error('Error recording failed turn:', error)
  }
}
