import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { useFileDropzone } from '../use-file-dropzone'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

afterEach(() => {
  vi.unstubAllGlobals()
})

it('refuses dropped files over the size limit without uploading them', async () => {
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const setUploadedFiles = vi.fn()
  const { result } = renderHook(() =>
    useFileDropzone({ uploadedFiles: [], setUploadedFiles, chatId: 'chat-1' })
  )
  const big = new File(['x'], 'big.pdf', { type: 'application/pdf' })
  Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })

  await act(() =>
    result.current.handleDrop({
      preventDefault: vi.fn(),
      dataTransfer: { files: [big] }
    } as unknown as React.DragEvent<HTMLDivElement>)
  )

  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    'File too large (max 5MB): big.pdf'
  )
  expect(fetchMock).not.toHaveBeenCalled()
  expect(setUploadedFiles).not.toHaveBeenCalled()
})
