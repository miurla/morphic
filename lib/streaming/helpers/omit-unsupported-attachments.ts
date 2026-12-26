import type { UIMessage } from 'ai'

import type { Model } from '@/lib/types/models'
import {
  acceptsAttachment,
  getConfiguredAttachmentTypes
} from '@/lib/utils/model-attachments'

import {
  describeAttachment,
  type FilePartLike,
  isFilePart
} from './attachment-parts'

/**
 * Replaces attachments the model cannot read with a text note.
 *
 * Attachments are replayed on every turn, so after switching models a single
 * unreadable file would otherwise make each later turn of the chat fail.
 */
export function omitUnsupportedAttachments(
  messages: UIMessage[],
  model: Model
): UIMessage[] {
  const types = getConfiguredAttachmentTypes(model)
  if (!types) return messages

  const isUnsupported = (part: UIMessage['parts'][number]) =>
    isFilePart(part) &&
    !acceptsAttachment(types, (part as FilePartLike).mediaType)

  return messages.map(message => {
    if (!message.parts.some(isUnsupported)) return message

    return {
      ...message,
      parts: message.parts.map(part =>
        isUnsupported(part)
          ? {
              type: 'text' as const,
              text: `[Attachment not included: ${describeAttachment(
                part as FilePartLike
              )}. The selected model cannot read this type of file. If the request depends on it, tell the user.]`
            }
          : part
      )
    }
  })
}
