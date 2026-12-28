import type { UIMessage } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { addMessageTurnFailure } from '@/lib/db/actions'

import { recordFailedTurn } from '../record-failed-turn'

vi.mock('@/lib/db/actions', () => ({ addMessageTurnFailure: vi.fn() }))

const context = { chatId: 'chat', userId: 'user' }
const failure = { failedModelIds: ['openai:model'] }
const messages = ['first', 'second'].map(
  (id): UIMessage => ({ id, role: 'user', parts: [] })
)

describe('recordFailedTurn', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('records the failure on the latest user message, once it is saved', async () => {
    let saved = () => {}
    const pendingInitialSave = new Promise<any>(resolve => {
      saved = () => resolve({})
    })

    const recorded = recordFailedTurn(
      { ...context, pendingInitialSave },
      messages,
      failure
    )
    await Promise.resolve()
    expect(addMessageTurnFailure).not.toHaveBeenCalled()

    saved()
    await recorded
    expect(addMessageTurnFailure).toHaveBeenCalledExactlyOnceWith(
      { chatId: 'chat', messageId: 'second', failure },
      'user'
    )
  })

  it('does not throw when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(addMessageTurnFailure).mockRejectedValueOnce(new Error('down'))

    await expect(
      recordFailedTurn(context, messages, failure)
    ).resolves.toBeUndefined()
  })
})
