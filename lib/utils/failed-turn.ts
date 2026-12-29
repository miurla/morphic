import type { UIMessage } from 'ai'

import { toPublicErrorPayload } from '@/lib/errors/public-error'
import type { UIMessageMetadata } from '@/lib/types/ai'

/** What a failed turn tells about the files it sent, kept on its user message. */
export type TurnFailure = Pick<
  UIMessageMetadata,
  'failedModelIds' | 'missingFiles'
>

/** Names a stored file for good, as its signed URL changes. */
export function getFileId(part: { key?: string; url?: string }) {
  return part.key ?? part.url
}

/**
 * What to remember of a failed turn, or null when it says nothing about files.
 *
 * A provider rarely says that a file is what it choked on, so any failure counts
 * against the model, except a rate limit. Storage that could not be read says
 * nothing about the model, which never got the file, and only matters later when
 * the file is gone.
 */
export function describeTurnFailure(
  messages: UIMessage[],
  modelId: string,
  error: unknown
): TurnFailure | null {
  const files = messages.flatMap(message =>
    message.parts.filter(part => part.type === 'file')
  )
  if (files.length === 0) return null

  const { code, type } = toPublicErrorPayload(error)
  if (code === 'attachment_unavailable') {
    const { statusCode, url } = error as { statusCode?: number; url?: string }
    if (statusCode !== 404 && statusCode !== 410) return null

    const file = files.find(
      part => part.url === url || URL.parse(part.url)?.href === url
    )
    const id = file && getFileId(file)
    return id ? { missingFiles: [id] } : null
  }

  return type === 'rate-limit' ? null : { failedModelIds: [modelId] }
}

export function getTurnFailure(metadata: unknown): Required<TurnFailure> {
  const { failedModelIds, missingFiles } = (metadata ?? {}) as UIMessageMetadata
  return {
    failedModelIds: Array.isArray(failedModelIds) ? failedModelIds : [],
    missingFiles: Array.isArray(missingFiles) ? missingFiles : []
  }
}

/** Adds a failure to the ones already on a user message's metadata. */
export function addTurnFailure(
  metadata: unknown,
  failure: TurnFailure
): UIMessageMetadata {
  const known = getTurnFailure(metadata)
  const added = getTurnFailure(failure)
  const failedModelIds = [
    ...new Set([...known.failedModelIds, ...added.failedModelIds])
  ]
  const missingFiles = [
    ...new Set([...known.missingFiles, ...added.missingFiles])
  ]

  return {
    ...(metadata as UIMessageMetadata | null | undefined),
    ...(failedModelIds.length > 0 && { failedModelIds }),
    ...(missingFiles.length > 0 && { missingFiles })
  }
}
