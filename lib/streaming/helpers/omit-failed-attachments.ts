import type { UIMessage } from 'ai'

import type { UIMessageMetadata } from '@/lib/types/ai'
import { getFailedModelIds } from '@/lib/utils/failed-turn'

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
  let failed = getFailedModelIds(messages[fileMessageIndex].metadata).includes(
    modelId
  )

  for (const message of messages.slice(fileMessageIndex + 1)) {
    if (message.role === 'user') {
      failed ||= getFailedModelIds(message.metadata).includes(modelId)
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
 * Replaces earlier attachments the model failed to answer with by a text note.
 *
 * Attachments are replayed on every turn, so a single file the model cannot
 * read would otherwise make every later turn of the chat fail, text-only ones
 * included. The outcome is tracked per model: another one still gets the file.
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
      !message.parts.some(isFilePart) ||
      !failedWithFilesOf(messages, index, modelId)
    ) {
      return message
    }

    return {
      ...message,
      parts: message.parts.map(part =>
        isFilePart(part)
          ? {
              type: 'text' as const,
              text: `[Attachment not included: ${describeAttachment(
                part as FilePartLike
              )}. The selected model returned an error when it was sent, so it may not support this type of file, and attaching it again would probably fail too. If the request depends on it, tell the user they can paste its content as text or select another model.]`
            }
          : part
      )
    }
  })
}
