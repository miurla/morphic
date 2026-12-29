import { RetryError, type UIMessage } from 'ai'

import {
  type PublicErrorCode,
  toPublicErrorPayload
} from '@/lib/errors/public-error'
import type { UIMessageMetadata } from '@/lib/types/ai'

/** What a failed turn tells about the files it sent, kept on its user message. */
export type TurnFailure = Pick<
  UIMessageMetadata,
  'failedModelIds' | 'missingFiles'
>

// The provider refused or never handled the request, whatever it carried.
const UNRELATED_CODES: ReadonlySet<PublicErrorCode> = new Set([
  'auth_required',
  'provider_auth',
  'provider_billing',
  'provider_quota'
])
const OVERLOADED_STATUSES = [503, 529]

/** Names a stored file for good, as its signed URL changes. */
export function getFileId(part: { key?: string; url?: string }) {
  return part.key ?? part.url
}

/**
 * What to remember of a failed turn, or null when it says nothing about files.
 *
 * A provider rarely says that a file is what it choked on, so any failure counts
 * against the model unless it is known to be about something else: a rate limit,
 * an overloaded provider, its credentials or billing. Other server errors do
 * count, as some deployments answer an unreadable file with one. Storage that
 * could not be read says nothing about the model, which never got the file, and
 * only matters later when the file is gone.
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

  // The SDK wraps an error it gave up retrying, which hides its status
  const cause = RetryError.isInstance(error) ? error.lastError : error
  const { statusCode, url } = (cause ?? {}) as {
    statusCode?: number
    url?: string
  }
  const { code, type } = toPublicErrorPayload(cause)
  if (code === 'attachment_unavailable') {
    if (statusCode !== 404 && statusCode !== 410) return null

    const file = files.find(
      part => part.url === url || URL.parse(part.url)?.href === url
    )
    const id = file && getFileId(file)
    return id ? { missingFiles: [id] } : null
  }

  const isUnrelated =
    type === 'rate-limit' ||
    UNRELATED_CODES.has(code) ||
    (statusCode !== undefined && OVERLOADED_STATUSES.includes(statusCode))
  return isUnrelated ? null : { failedModelIds: [modelId] }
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
