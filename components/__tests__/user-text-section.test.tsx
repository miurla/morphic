import React from 'react'

import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { UserTextSection } from '../user-text-section'

// jsdom has no matchMedia, so a case runs as a touch device only when it
// installs one that says so.
const setCoarsePointer = (coarse: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query === '(pointer: coarse)'
  }))

function openEditor() {
  const onUpdateMessage = vi.fn().mockResolvedValue(undefined)
  const { container } = render(
    <UserTextSection
      content="first line"
      messageId="m1"
      onUpdateMessage={onUpdateMessage}
    />
  )
  fireEvent.click(
    container.querySelector('.tabler-icon-pencil')!.closest('button')!
  )
  const textarea = screen.getByRole('textbox')
  fireEvent.change(textarea, { target: { value: 'first line\nsecond' } })
  return { onUpdateMessage, textarea }
}

// Returns whether the key was cancelled: an uncancelled Enter is what lets
// the browser insert the new line.
function pressEnter(textarea: HTMLElement, init: KeyboardEventInit = {}) {
  const event = createEvent.keyDown(textarea, { key: 'Enter', ...init })
  fireEvent(textarea, event)
  return event.defaultPrevented
}

afterEach(() => vi.unstubAllGlobals())

describe('UserTextSection', () => {
  test('Enter saves the edit with a mouse or trackpad as the pointer', () => {
    setCoarsePointer(false)
    const { onUpdateMessage, textarea } = openEditor()

    expect(pressEnter(textarea)).toBe(true)
    expect(onUpdateMessage).toHaveBeenCalledOnce()
    expect(onUpdateMessage).toHaveBeenCalledWith('m1', 'first line\nsecond')
  })

  test('Enter inserts a new line instead of saving on an on-screen keyboard', () => {
    setCoarsePointer(true)
    const { onUpdateMessage, textarea } = openEditor()

    expect(pressEnter(textarea)).toBe(false)
    expect(onUpdateMessage).not.toHaveBeenCalled()
  })

  test('the Save button still saves on an on-screen keyboard', () => {
    setCoarsePointer(true)
    const { onUpdateMessage } = openEditor()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onUpdateMessage).toHaveBeenCalledOnce()
    expect(onUpdateMessage).toHaveBeenCalledWith('m1', 'first line\nsecond')
  })

  test.each([false, true])(
    'Shift+Enter never saves (coarse pointer: %s)',
    coarse => {
      setCoarsePointer(coarse)
      const { onUpdateMessage, textarea } = openEditor()

      expect(pressEnter(textarea, { shiftKey: true })).toBe(false)
      expect(onUpdateMessage).not.toHaveBeenCalled()
    }
  )
})
