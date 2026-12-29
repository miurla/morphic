import type { UIMessage } from 'ai'

import type { UIMessageMetadata } from '@/lib/types/ai'
import { getFileId, getTurnFailure } from '@/lib/utils/failed-turn'

import {
  describeAttachment,
  type FilePartLike,
  isFilePart
} from './attachment-parts'
import { hasResponseContentPart } from './has-response-content'

type AttachmentOutcome = {
  /** The model failed the first time it was sent the files of the message. */
  failed: boolean
  isMissing: (file: FilePartLike) => boolean
}

/**
 * What the turns since each message with a file tell about that file.
 *
 * Read from the last message back, so that each message is visited once however
 * long the history is: guests send their own.
 *
 * For a model, only its first outcome counts. Once it has failed, the files are
 * left out, so an answer it gives on a later turn says nothing about them. The
 * turn the files came with is the exception, as retrying it sends them again.
 *
 * For a file gone from storage, neither an earlier answer nor the model matters.
 * Only an answer to the turn the file came with tells that it is back.
 */
function getAttachmentOutcomes(
  messages: UIMessage[],
  modelId: string
): Map<number, AttachmentOutcome> {
  const outcomes = new Map<number, AttachmentOutcome>()
  // Each describes the messages after the current one.
  let failedFirst = false
  let answeredByModel = false
  const missingLater = new Set<string>()

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    const { failedModelIds, missingFiles } = getTurnFailure(message.metadata)

    if (message.role === 'user') {
      const failedHere = failedModelIds.includes(modelId)

      if (message.parts.some(isFilePart)) {
        const next = messages[index + 1]
        const wasAnswered =
          next?.role === 'assistant' && hasResponseContentPart(next)
        const missing = new Set(
          message.parts.flatMap(part => {
            const id = isFilePart(part) && getFileId(part as FilePartLike)
            return id &&
              (missingLater.has(id) ||
                (!wasAnswered && missingFiles.includes(id)))
              ? [id]
              : []
          })
        )
        outcomes.set(index, {
          failed: failedHere ? !answeredByModel : failedFirst,
          isMissing: file => missing.has(getFileId(file) ?? '')
        })
      }

      failedFirst ||= failedHere
      answeredByModel = false
    } else if (
      (message.metadata as UIMessageMetadata | undefined)?.modelId ===
        modelId &&
      hasResponseContentPart(message)
    ) {
      failedFirst = false
      answeredByModel = true
    }

    missingFiles.forEach(id => missingLater.add(id))
  }

  return outcomes
}

/**
 * Replaces earlier attachments that made a turn fail by a text note.
 *
 * Attachments are replayed on every turn, so a single file the model cannot
 * read, or that is gone from storage, would otherwise make every later turn of
 * the chat fail, text-only ones included. A model's failures are its own:
 * another one still gets the file.
 *
 * The latest user message keeps its files, so that retrying sends them again.
 */
export function omitFailedAttachments(
  messages: UIMessage[],
  modelId: string
): UIMessage[] {
  const currentTurnIndex = messages.findLastIndex(
    message => message.role === 'user'
  )
  const outcomes = getAttachmentOutcomes(messages, modelId)

  return messages.map((message, index) => {
    const outcome = outcomes.get(index)
    if (!outcome || index >= currentTurnIndex) return message

    let replaced = false
    const parts = message.parts.map(part => {
      if (!isFilePart(part)) return part

      const file = part as FilePartLike
      const reason = outcome.isMissing(file)
        ? 'It is no longer available. If the request depends on it, ask the user to attach it again.'
        : outcome.failed
          ? 'The selected model returned an error when it was sent, so it may not support this type of file, and attaching it again would probably fail too. If the request depends on it, tell the user they can paste its content as text or select another model.'
          : null
      if (!reason) return part

      replaced = true
      return {
        type: 'text' as const,
        text: `[Attachment not included: ${describeAttachment(file)}. ${reason}]`
      }
    })

    return replaced ? { ...message, parts } : message
  })
}
