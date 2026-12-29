import type { UIMessage } from 'ai'

import type { UIMessageMetadata } from '@/lib/types/ai'
import { getFileId, getTurnFailure } from '@/lib/utils/failed-turn'

import {
  describeAttachment,
  type FilePartLike,
  isFilePart
} from './attachment-parts'
import { hasResponseContentPart } from './has-response-content'

/**
 * Whether the model failed the first time it was sent the files of a message.
 *
 * Only its first outcome counts. Once it has failed, the files are left out, so
 * an answer it gives on a later turn says nothing about them. The turn the files
 * came with is the exception, as retrying it sends them again.
 */
function failedWithFilesOf(
  messages: UIMessage[],
  fileMessageIndex: number,
  modelId: string
): boolean {
  const failedAt = (message: UIMessage) =>
    getTurnFailure(message.metadata).failedModelIds.includes(modelId)
  let failed = failedAt(messages[fileMessageIndex])

  for (const message of messages.slice(fileMessageIndex + 1)) {
    if (message.role === 'user') {
      failed ||= failedAt(message)
      if (failed) return true
    } else if (
      (message.metadata as UIMessageMetadata | undefined)?.modelId ===
        modelId &&
      hasResponseContentPart(message)
    ) {
      return false
    }
  }

  return failed
}

/**
 * Whether a file of a message was found missing from storage since it was sent.
 *
 * An answer before that does not matter, unlike for a model that cannot read the
 * file, nor does the model. Only an answer to the turn the file came with tells
 * that it is back, as retrying that one sends it again.
 */
function isMissing(
  messages: UIMessage[],
  fileMessageIndex: number,
  file: FilePartLike
): boolean {
  const id = getFileId(file)
  if (!id) return false

  return messages.some((message, index) => {
    if (
      index < fileMessageIndex ||
      !getTurnFailure(message.metadata).missingFiles.includes(id)
    ) {
      return false
    }

    const next = messages[index + 1]
    const wasAnswered =
      next?.role === 'assistant' && hasResponseContentPart(next)
    return index > fileMessageIndex || !wasAnswered
  })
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

  return messages.map((message, index) => {
    if (
      index >= currentTurnIndex ||
      message.role !== 'user' ||
      !message.parts.some(isFilePart)
    ) {
      return message
    }

    const failed = failedWithFilesOf(messages, index, modelId)
    let replaced = false
    const parts = message.parts.map(part => {
      if (!isFilePart(part)) return part

      const file = part as FilePartLike
      const reason = isMissing(messages, index, file)
        ? 'It is no longer available. If the request depends on it, ask the user to attach it again.'
        : failed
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
