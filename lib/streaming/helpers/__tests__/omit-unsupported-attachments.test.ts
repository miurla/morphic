import type { UIMessage } from 'ai'
import { afterEach, expect, it, vi } from 'vitest'

import { omitUnsupportedAttachments } from '../omit-unsupported-attachments'

const model = {
  id: 'a',
  name: 'a',
  provider: 'Local',
  providerId: 'openai-compatible'
}
const image = {
  type: 'file' as const,
  mediaType: 'image/png',
  filename: 'photo.png',
  url: 'https://files.example/photo.png'
}
const pdf = {
  type: 'file' as const,
  mediaType: 'application/pdf',
  filename: 'report.pdf',
  url: 'https://files.example/report.pdf'
}
const messages: UIMessage[] = [
  {
    id: '1',
    role: 'user',
    parts: [{ type: 'text', text: 'Read' }, pdf, image]
  },
  { id: '2', role: 'assistant', parts: [{ type: 'text', text: 'Done' }] },
  { id: '3', role: 'user', parts: [pdf] }
]

afterEach(() => {
  vi.unstubAllEnvs()
})

it('returns the messages untouched without a setting', () => {
  expect(omitUnsupportedAttachments(messages, model)).toBe(messages)
})

it('replaces unreadable files in every turn and keeps the others', () => {
  vi.stubEnv('OPENAI_COMPATIBLE_ATTACHMENT_TYPES', 'image')

  const result = omitUnsupportedAttachments(messages, model)
  const note = {
    type: 'text',
    text: expect.stringContaining(
      '[Attachment not included: "report.pdf" (application/pdf).'
    )
  }

  expect(result[0].parts).toEqual([{ type: 'text', text: 'Read' }, note, image])
  expect(result[1]).toBe(messages[1])
  expect(result[2].parts).toEqual([note])
  // The stored message is not modified
  expect(messages[2].parts).toEqual([pdf])
})
