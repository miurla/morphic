import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { useFileDropzone } from '../use-file-dropzone'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

afterEach(() => {
  vi.unstubAllGlobals()
})

it('refuses dropped files the selected model cannot read and uploads the rest', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ file: {} })
  })
  vi.stubGlobal('fetch', fetchMock)
  const { result } = renderHook(() =>
    useFileDropzone({
      uploadedFiles: [],
      setUploadedFiles: vi.fn(),
      chatId: 'chat-1',
      modelSelectorData: {
        enabled: true,
        hasAvailableModels: true,
        selectedModelKey: 'openai-compatible:a',
        modelsByProvider: {
          Local: [
            {
              id: 'a',
              name: 'Model A',
              provider: 'Local',
              providerId: 'openai-compatible',
              attachmentTypes: ['image']
            }
          ]
        }
      }
    })
  )

  await act(() =>
    result.current.handleDrop({
      preventDefault: vi.fn(),
      dataTransfer: {
        files: [
          new File(['x'], 'report.pdf', { type: 'application/pdf' }),
          new File(['x'], 'photo.png', { type: 'image/png' })
        ]
      }
    } as unknown as React.DragEvent<HTMLDivElement>)
  )

  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    'Model A cannot read: report.pdf'
  )
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(fetchMock.mock.calls[0][1].body.get('file').name).toBe('photo.png')
})
