import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  MODEL_SELECTION_COOKIE,
  serializeModelSelectionCookie
} from '@/lib/config/model-selection-cookie'

import { deleteCookie, setCookie } from '../cookies'
import {
  acceptsAttachment,
  getConfiguredAttachmentTypes,
  getSelectedModel
} from '../model-attachments'

const compatible = (id: string) => ({ id, providerId: 'openai-compatible' })
const configure = (value: string) =>
  vi.stubEnv('OPENAI_COMPATIBLE_ATTACHMENT_TYPES', value)

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('getConfiguredAttachmentTypes', () => {
  it('knows nothing when unset or empty', () => {
    expect(getConfiguredAttachmentTypes(compatible('a'))).toBeUndefined()
    configure('')
    expect(getConfiguredAttachmentTypes(compatible('a'))).toBeUndefined()
  })

  it('applies the default, and model entries over it in any order', () => {
    configure('org/a:1 = image, PDF; image; b=none')

    expect(getConfiguredAttachmentTypes(compatible('org/a:1'))).toEqual([
      'image',
      'pdf'
    ])
    expect(getConfiguredAttachmentTypes(compatible('b'))).toEqual([])
    expect(getConfiguredAttachmentTypes(compatible('c'))).toEqual(['image'])
  })

  it('leaves models without an entry unrestricted when there is no default', () => {
    configure('b=none')
    expect(getConfiguredAttachmentTypes(compatible('a'))).toBeUndefined()
  })

  it.each(['imgae', 'image,word', 'image,none', 'a='])(
    'ignores the invalid entry %s with a warning',
    value => {
      configure(value)
      expect(getConfiguredAttachmentTypes(compatible('a'))).toBeUndefined()
      expect(console.warn).toHaveBeenCalledOnce()
    }
  )

  it('does not apply to other providers', () => {
    configure('none')
    expect(
      getConfiguredAttachmentTypes({ id: 'a', providerId: 'openai' })
    ).toBeUndefined()
  })
})

describe('acceptsAttachment', () => {
  it('matches media types', () => {
    expect(acceptsAttachment(undefined, 'application/pdf')).toBe(true)
    expect(acceptsAttachment(['image'], 'image/png')).toBe(true)
    expect(acceptsAttachment(['image'], 'application/pdf')).toBe(false)
    expect(acceptsAttachment(['pdf'], 'image/jpeg')).toBe(false)
    expect(acceptsAttachment([], 'image/jpeg')).toBe(false)
  })
})

describe('getSelectedModel', () => {
  const model = (id: string) => ({
    ...compatible(id),
    name: id,
    provider: 'Local'
  })
  const data = {
    enabled: true,
    modelsByProvider: { Local: [model('a'), model('org/b:1')] },
    selectedModelKey: 'openai-compatible:a',
    hasAvailableModels: true
  }

  afterEach(() => deleteCookie(MODEL_SELECTION_COOKIE))

  it('prefers the saved choice over the initial selection', () => {
    expect(getSelectedModel(data)?.id).toBe('a')

    setCookie(
      MODEL_SELECTION_COOKIE,
      serializeModelSelectionCookie({
        providerId: 'openai-compatible',
        modelId: 'org/b:1'
      })
    )
    expect(getSelectedModel(data)?.id).toBe('org/b:1')
  })

  it('returns nothing without selector data', () => {
    expect(getSelectedModel(undefined)).toBeUndefined()
  })
})
