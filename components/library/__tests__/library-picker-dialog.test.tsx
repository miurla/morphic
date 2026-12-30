import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { LibraryPickerDialog } from '../library-picker-dialog'

const state = vi.hoisted(() => {
  const note = {
    id: 'example',
    title: 'C#',
    content: 'Use `my_config` to configure the build.'
  }
  return {
    note,
    notesCache: { notes: [note] },
    filesCache: { files: [] },
    replaceNotesCache: vi.fn(),
    replaceFilesCache: vi.fn(),
    searchNotes: vi.fn(),
    searchFiles: vi.fn()
  }
})

vi.mock('../library-context', () => ({ useLibrary: () => state }))
vi.mock('@/lib/actions/notes', () => ({
  listNotes: vi.fn(),
  searchNotes: state.searchNotes
}))
vi.mock('@/lib/actions/files', () => ({
  listFiles: vi.fn(),
  searchFiles: state.searchFiles
}))
vi.mock('@/lib/analytics/posthog-client', () => ({ captureClient: vi.fn() }))

const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'scrollIntoView'
)

function renderPicker() {
  render(
    <LibraryPickerDialog
      open
      onOpenChange={vi.fn()}
      onAttachNote={vi.fn()}
      onAttachFile={vi.fn()}
    />
  )
  return screen.getByRole('combobox')
}

describe('library picker note search', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      value: vi.fn(),
      configurable: true
    })
    state.searchNotes.mockResolvedValue({ success: true, notes: [state.note] })
    state.searchFiles.mockResolvedValue({ success: true, files: [] })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    if (scrollIntoViewDescriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        'scrollIntoView',
        scrollIntoViewDescriptor
      )
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  test('shows the literal hash in the cached note title', async () => {
    renderPicker()

    expect(await screen.findByRole('option', { name: /C#/ })).toBeVisible()
  })

  test('renders a hash-only normalized title without falling back to Untitled note', async () => {
    const previous = state.notesCache.notes
    state.notesCache.notes = [{ ...state.note, id: 'hash-only', title: '#' }]
    try {
      renderPicker()

      const option = await screen.findByRole('option', {
        name: /configure the build/
      })
      expect(option).toHaveTextContent('#')
      expect(option).not.toHaveTextContent('Untitled note')
    } finally {
      state.notesCache.notes = previous
    }
  })

  test('keeps a cached note visible for punctuation-only local search', async () => {
    const input = renderPicker()
    await screen.findByRole('option', { name: /configure the build/ })

    await act(async () => {
      fireEvent.change(input, { target: { value: '#' } })
    })

    expect(
      screen.getByRole('option', { name: /configure the build/ })
    ).toBeVisible()
    expect(state.searchNotes).not.toHaveBeenCalled()
  })

  test('keeps a title match visible when the server also returns it', async () => {
    state.searchNotes.mockResolvedValueOnce({
      success: true,
      notes: [{ ...state.note, content: 'Refreshed notes' }]
    })
    const input = renderPicker()
    await screen.findByRole('option', { name: /configure the build/ })

    fireEvent.change(input, { target: { value: 'c#' } })

    await waitFor(() =>
      expect(state.searchNotes).toHaveBeenCalledWith({ query: 'c#', limit: 12 })
    )
    expect(
      await screen.findByRole('option', { name: /Refreshed notes/ })
    ).toBeVisible()
  })

  test('matches an inline identifier in note content before the server responds', async () => {
    state.searchNotes.mockImplementationOnce(() => new Promise(() => {}))
    const input = renderPicker()
    await screen.findByRole('option', { name: /configure the build/ })

    await act(async () => {
      fireEvent.change(input, { target: { value: 'MY_CONFIG' } })
    })

    expect(
      screen.getByRole('option', { name: /configure the build/ })
    ).toBeVisible()
  })
})
