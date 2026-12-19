import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { shareChat } from '@/lib/actions/chat'

import { ChatShare } from '../chat-share'

vi.mock('@/lib/actions/chat', () => ({ shareChat: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const shareUrl = new URL('/search/chat-1', window.location.origin).href

async function openShareDialog() {
  render(<ChatShare chatId="chat-1" />)
  fireEvent.click(screen.getByRole('button'))
  fireEvent.click(screen.getByRole('button', { name: 'Get link' }))
  return screen.findByRole('button', { name: 'Copy link' })
}

describe('ChatShare', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(shareChat).mockResolvedValue({ id: 'chat-1' } as Awaited<
      ReturnType<typeof shareChat>
    >)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the share URL available when the Clipboard API is unavailable', async () => {
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, { clipboard: { value: undefined } })
    )

    fireEvent.click(await openShareDialog())

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Share link' })).toHaveValue(
      shareUrl
    )
  })

  it('keeps the share URL available when the clipboard write is rejected', async () => {
    const writeText = vi
      .fn()
      .mockRejectedValue(
        new DOMException('Clipboard denied', 'NotAllowedError')
      )
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, { clipboard: { value: { writeText } } })
    )

    fireEvent.click(await openShareDialog())

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(writeText).toHaveBeenCalledWith(shareUrl)
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'Share link' })).toHaveValue(
      shareUrl
    )
  })

  it('does not report success or dismiss while the clipboard write is pending', async () => {
    let complete!: () => void
    const writeText = vi.fn(
      () =>
        new Promise<void>(resolve => {
          complete = resolve
        })
    )
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, { clipboard: { value: { writeText } } })
    )

    fireEvent.click(await openShareDialog())

    expect(writeText).toHaveBeenCalledWith(shareUrl)
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => complete())
    expect(toast.success).toHaveBeenCalledWith('Link copied to clipboard')
    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
