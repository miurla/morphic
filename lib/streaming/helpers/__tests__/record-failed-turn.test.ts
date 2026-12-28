import type { UIMessage } from 'ai'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { addFailedModelToMessage } from '@/lib/db/actions'

import { recordFailedTurn } from '../record-failed-turn'

vi.mock('@/lib/db/actions', () => ({ addFailedModelToMessage: vi.fn() }))

const context = { chatId: 'chat', userId: 'user', modelId: 'openai:model' }
const messages = ['first', 'second'].map(
  (id): UIMessage => ({ id, role: 'user', parts: [] })
)

describe('recordFailedTurn', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('records the model on the latest user message, once it is saved', async () => {
    let saved = () => {}
    const pendingInitialSave = new Promise<any>(resolve => {
      saved = () => resolve({})
    })

    const recorded = recordFailedTurn(
      { ...context, pendingInitialSave },
      messages
    )
    await Promise.resolve()
    expect(addFailedModelToMessage).not.toHaveBeenCalled()

    saved()
    await recorded
    expect(addFailedModelToMessage).toHaveBeenCalledExactlyOnceWith(
      { chatId: 'chat', messageId: 'second', modelId: 'openai:model' },
      'user'
    )
  })

  it('does not throw when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(addFailedModelToMessage).mockRejectedValueOnce(new Error('down'))

    await expect(recordFailedTurn(context, messages)).resolves.toBeUndefined()
  })
})
