import type { UIMessage } from 'ai'

import { toPublicErrorPayload } from '@/lib/errors/public-error'
import type { UIMessageMetadata } from '@/lib/types/ai'

/**
 * Whether a failed turn is worth remembering against the attachments it sent.
 *
 * A provider rarely says that a file is what it choked on, so any failure
 * counts, except the ones known to say nothing about the model and the file: a
 * rate limit, and storage that could not be read, unless the file is gone and
 * would fail every later turn too.
 */
export function mayBeAttachmentFailure(
  messages: UIMessage[],
  error: unknown
): boolean {
  if (!messages.some(message => message.parts.some(p => p.type === 'file'))) {
    return false
  }

  const { code, type } = toPublicErrorPayload(error)
  if (code === 'attachment_unavailable') {
    const { statusCode } = error as { statusCode?: number }
    return statusCode === 404 || statusCode === 410
  }

  return type !== 'rate-limit'
}

export function getFailedModelIds(metadata: unknown): string[] {
  const ids = (metadata as UIMessageMetadata | null | undefined)?.failedModelIds
  return Array.isArray(ids) ? ids : []
}

/** Notes on a user message's metadata that a model failed to answer it. */
export function addFailedModelId(
  metadata: unknown,
  modelId: string
): UIMessageMetadata {
  return {
    ...(metadata as UIMessageMetadata | null | undefined),
    failedModelIds: [...new Set([...getFailedModelIds(metadata), modelId])]
  }
}
