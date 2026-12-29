import type { UIMessage } from 'ai'

import { addMessageTurnFailure } from '@/lib/db/actions'
import type { TurnFailure } from '@/lib/utils/failed-turn'

import type { StreamContext } from './types'

/**
 * Saves on the user message of a failed turn what it tells about its files.
 */
export async function recordFailedTurn(
  context: Pick<StreamContext, 'chatId' | 'userId' | 'pendingInitialSave'>,
  messages: UIMessage[],
  failure: TurnFailure
): Promise<void> {
  const userMessage = messages.findLast(message => message.role === 'user')
  if (!userMessage) return

  try {
    // The first message of a new chat is saved in the background
    await context.pendingInitialSave
    await addMessageTurnFailure(
      { chatId: context.chatId, messageId: userMessage.id, failure },
      context.userId
    )
  } catch (error) {
    // The turn has already failed, so this must not hide its error
    console.error('Error recording failed turn:', error)
  }
}
