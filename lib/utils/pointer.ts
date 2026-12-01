const COARSE_POINTER_QUERY = '(pointer: coarse)'

/**
 * Whether the primary pointing device is a finger rather than a mouse or
 * trackpad, as on a phone or tablet. There the user types on an on-screen
 * keyboard, whose return key is its only Enter and comes with no Shift to
 * hold. A touch laptop keeps a fine primary pointer.
 *
 * Read on each call, so that a tablet which later pairs a mouse picks up the
 * desktop behaviour.
 */
export function hasCoarsePointer(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia(COARSE_POINTER_QUERY).matches
  )
}
