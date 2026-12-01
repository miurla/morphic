import { afterEach, describe, expect, it, vi } from 'vitest'

import { hasCoarsePointer } from '../pointer'

const installMatchMedia = (matching: string[]) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matching.includes(query)
  }))
}

afterEach(() => vi.unstubAllGlobals())

describe('hasCoarsePointer', () => {
  it('is false where matchMedia is missing', () => {
    // jsdom has none, which is how the component tests run.
    expect(hasCoarsePointer()).toBe(false)
  })

  it('follows the primary pointer', () => {
    installMatchMedia(['(pointer: coarse)'])
    expect(hasCoarsePointer()).toBe(true)

    installMatchMedia([])
    expect(hasCoarsePointer()).toBe(false)
  })

  it('ignores a touch screen that is not the primary pointer', () => {
    // A touch laptop reports a coarse secondary pointer and a fine primary.
    installMatchMedia(['(any-pointer: coarse)'])
    expect(hasCoarsePointer()).toBe(false)
  })

  it('is read on each call', () => {
    let coarse = true
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: coarse && query === '(pointer: coarse)'
    }))

    expect(hasCoarsePointer()).toBe(true)
    // The browser comes to report a fine pointer as the primary one.
    coarse = false
    expect(hasCoarsePointer()).toBe(false)
  })
})
