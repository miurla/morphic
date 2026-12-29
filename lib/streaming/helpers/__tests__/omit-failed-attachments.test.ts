import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'

import { omitFailedAttachments } from '../omit-failed-attachments'

const MODEL = 'openai-compatible:text-model'
const OTHER = 'openai-compatible:pdf-model'

function user(
  text: string,
  { file, failed }: { file?: string; failed?: string[] } = {}
): UIMessage {
  return {
    id: text,
    role: 'user',
    parts: [
      { type: 'text', text },
      ...(file
        ? [
            {
              type: 'file' as const,
              mediaType: 'application/pdf',
              filename: file,
              url: `https://uploads.example.com/${file}`
            }
          ]
        : [])
    ],
    ...(failed && { metadata: { failedModelIds: failed } })
  }
}

function answer(modelId: string, parts?: UIMessage['parts']): UIMessage {
  return {
    id: `answer-${modelId}`,
    role: 'assistant',
    parts: parts ?? [{ type: 'text', text: 'Answer' }],
    metadata: { modelId }
  }
}

/** Names of the files still sent to the model. */
function sentFiles(messages: UIMessage[], modelId = MODEL) {
  return omitFailedAttachments(messages, modelId).flatMap(message =>
    message.parts.flatMap(part => (part.type === 'file' ? part.filename : []))
  )
}

describe('omitFailedAttachments', () => {
  it('replaces the file of a failed turn with a note', () => {
    const messages = [
      user('read this', { file: 'a.pdf', failed: [MODEL] }),
      user('hello')
    ]

    const result = omitFailedAttachments(messages, MODEL)

    expect(result[0].parts).toEqual([
      { type: 'text', text: 'read this' },
      {
        type: 'text',
        text: expect.stringContaining('"a.pdf" (application/pdf)')
      }
    ])
    expect(result[1]).toBe(messages[1])
    // What is stored and shown stays as it is
    expect(messages[0].parts[1].type).toBe('file')
  })

  it('keeps leaving the file out after later answers', () => {
    expect(
      sentFiles([
        user('read this', { file: 'a.pdf', failed: [MODEL] }),
        user('hello'),
        answer(MODEL),
        user('and now?')
      ])
    ).toEqual([])
  })

  it('keeps the file on the latest message, so that a retry sends it', () => {
    expect(
      sentFiles([user('read this', { file: 'a.pdf', failed: [MODEL] })])
    ).toEqual(['a.pdf'])
  })

  it('keeps the file once a retry of its turn was answered', () => {
    expect(
      sentFiles([
        user('read this', { file: 'a.pdf', failed: [MODEL] }),
        answer(MODEL),
        user('and now?')
      ])
    ).toEqual(['a.pdf'])
  })

  it('keeps the file of a turn that was stopped', () => {
    // Saved chats end on the user message; guest ones keep an empty response
    expect(sentFiles([user('read', { file: 'a.pdf' }), user('hi')])).toEqual([
      'a.pdf'
    ])
    expect(
      sentFiles([
        user('read', { file: 'a.pdf' }),
        answer(MODEL, []),
        user('hi')
      ])
    ).toEqual(['a.pdf'])
  })

  it('does not take the empty response of a failed guest turn for an answer', () => {
    expect(
      sentFiles([
        user('read', { file: 'a.pdf', failed: [MODEL] }),
        answer(MODEL, [{ type: 'step-start' }]),
        user('hi')
      ])
    ).toEqual([])
  })

  describe('after switching models', () => {
    const switched = [
      user('read this', { file: 'a.pdf' }),
      answer(OTHER),
      user('summarize', { failed: [MODEL] })
    ]

    it('leaves out a file only the other model answered with', () => {
      expect(sentFiles([...switched, user('hello')])).toEqual([])
    })

    it('leaves it out when the failed turn is retried', () => {
      expect(sentFiles(switched)).toEqual([])
    })

    it('still leaves it out after that retry was answered', () => {
      expect(sentFiles([...switched, answer(MODEL), user('hello')])).toEqual([])
    })

    it('still sends it to the model that answered with it', () => {
      expect(sentFiles([...switched, user('hello')], OTHER)).toEqual(['a.pdf'])
    })

    it('still sends it to a model that has not been tried', () => {
      expect(sentFiles([...switched, user('hello')], 'openai:new')).toEqual([
        'a.pdf'
      ])
    })
  })

  it('keeps an earlier file the model did answer with', () => {
    expect(
      sentFiles([
        user('look', { file: 'image.png' }),
        answer(MODEL),
        user('read this', { file: 'a.pdf', failed: [MODEL] }),
        user('hello')
      ])
    ).toEqual(['image.png'])
  })

  describe('with a file gone from storage', () => {
    const gone = (message: UIMessage, file = 'a.pdf'): UIMessage => ({
      ...message,
      metadata: { missingFiles: [`https://uploads.example.com/${file}`] }
    })

    it('leaves it out for every model, though one had answered with it', () => {
      const messages = [
        user('read this', { file: 'a.pdf' }),
        answer(MODEL),
        gone(user('and now?')),
        user('hello')
      ]

      expect(sentFiles(messages)).toEqual([])
      expect(sentFiles(messages, OTHER)).toEqual([])
      expect(omitFailedAttachments(messages, MODEL)[0].parts[1]).toMatchObject({
        text: expect.stringContaining('ask the user to attach it again')
      })
    })

    it('leaves it out when the failed turn is retried, and after', () => {
      const messages = [
        user('read this', { file: 'a.pdf' }),
        answer(MODEL),
        gone(user('and now?'))
      ]

      expect(sentFiles(messages)).toEqual([])
      expect(sentFiles([...messages, answer(MODEL), user('hello')])).toEqual([])
    })

    it('keeps the other files', () => {
      expect(
        sentFiles([
          user('one', { file: 'a.pdf' }),
          answer(MODEL),
          user('two', { file: 'b.pdf' }),
          answer(MODEL),
          gone(user('three')),
          user('hello')
        ])
      ).toEqual(['b.pdf'])
    })

    it('sends it again once back, when attached or retried after', () => {
      const failed = gone(user('read this', { file: 'a.pdf' }))

      expect(
        sentFiles([failed, user('again', { file: 'a.pdf' }), answer(MODEL)])
      ).toEqual(['a.pdf'])
      expect(sentFiles([failed, answer(MODEL), user('hello')])).toEqual([
        'a.pdf'
      ])
      expect(sentFiles([failed, user('hello')])).toEqual([])
    })
  })

  it('reads each message of a long history a fixed number of times', () => {
    const readsPerMessage = (count: number) => {
      let reads = 0
      const messages = Array.from({ length: count }, (_, index) => {
        const { metadata, ...message } = user('read', { file: `${index}.pdf` })
        return Object.defineProperty(message, 'metadata', {
          get: () => {
            reads++
            return metadata
          }
        }) as UIMessage
      })
      omitFailedAttachments(messages, MODEL)
      return reads / count
    }

    expect(readsPerMessage(200)).toBe(readsPerMessage(20))
  })

  it('ignores malformed metadata', () => {
    const message = user('read', { file: 'a.pdf' })
    message.metadata = { failedModelIds: MODEL, missingFiles: 'a.pdf' }

    expect(sentFiles([message, user('hi')])).toEqual(['a.pdf'])
  })
})
