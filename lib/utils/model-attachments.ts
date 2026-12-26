import {
  MODEL_SELECTION_COOKIE,
  parseModelSelectionCookie
} from '@/lib/config/model-selection-cookie'
import type { ModelSelectorData } from '@/lib/types/model-selector'
import type { AttachmentType, Model } from '@/lib/types/models'

import { getCookie } from './cookies'

function parseTypes(raw: string): AttachmentType[] | undefined {
  const names = raw
    .split(',')
    .map(name => name.trim().toLowerCase())
    .filter(Boolean)

  if (names.length === 1 && names[0] === 'none') return []
  if (
    names.length === 0 ||
    !names.every(name => name === 'image' || name === 'pdf')
  ) {
    return undefined
  }
  return names as AttachmentType[]
}

/**
 * Attachment types a model accepts, or undefined when nothing is known, which
 * means no restriction.
 *
 * OpenAI-compatible endpoints do not report this, so the operator declares it
 * in OPENAI_COMPATIBLE_ATTACHMENT_TYPES: entries separated by `;`, each either
 * a default (`image`) or for one model (`model-id=image,pdf`). An entry that
 * cannot be parsed is ignored, so that a typo never blocks attachments.
 */
export function getConfiguredAttachmentTypes(
  model: Pick<Model, 'id' | 'providerId'>
): AttachmentType[] | undefined {
  if (model.providerId !== 'openai-compatible') return undefined

  let defaultTypes: AttachmentType[] | undefined
  let modelTypes: AttachmentType[] | undefined

  const entries = (process.env.OPENAI_COMPATIBLE_ATTACHMENT_TYPES ?? '')
    .split(';')
    .map(entry => entry.trim())
    .filter(Boolean)

  for (const entry of entries) {
    const separator = entry.lastIndexOf('=')
    const types = parseTypes(entry.slice(separator + 1))
    if (!types) {
      console.warn(
        `[ModelAttachments] Ignoring invalid OPENAI_COMPATIBLE_ATTACHMENT_TYPES entry "${entry}"`
      )
    } else if (separator === -1) {
      defaultTypes = types
    } else if (entry.slice(0, separator).trim() === model.id) {
      modelTypes = types
    }
  }

  return modelTypes ?? defaultTypes
}

export function acceptsAttachment(
  types: AttachmentType[] | undefined,
  mediaType: string | undefined
): boolean {
  if (!types) return true
  if (mediaType?.startsWith('image/')) return types.includes('image')
  if (mediaType === 'application/pdf') return types.includes('pdf')
  return true
}

/** The model shown in the selector. Browser only: reads the cookie it sets. */
export function getSelectedModel(
  data: ModelSelectorData | undefined
): Model | undefined {
  const models = Object.values(data?.modelsByProvider ?? {}).flat()
  const saved = parseModelSelectionCookie(getCookie(MODEL_SELECTION_COOKIE))

  return (
    models.find(
      model =>
        model.providerId === saved?.providerId && model.id === saved.modelId
    ) ??
    models.find(
      model => `${model.providerId}:${model.id}` === data?.selectedModelKey
    )
  )
}

export function unreadableFilesMessage(
  model: Model | undefined,
  names: string[]
): string {
  return `${model?.name ?? 'The selected model'} cannot read: ${names.join(', ')}`
}
