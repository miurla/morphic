'use client'

import { useState } from 'react'

export interface useCopyToClipboardProps {
  timeout?: number
}

export function useCopyToClipboard({
  timeout = 2000
}: useCopyToClipboardProps) {
  const [isCopied, setIsCopied] = useState(false)

  const copyToClipboard = async (value: string) => {
    if (typeof window === 'undefined' || !navigator.clipboard?.writeText) {
      return false
    }

    if (!value) {
      return false
    }

    try {
      await navigator.clipboard.writeText(value)
      setIsCopied(true)

      setTimeout(() => {
        setIsCopied(false)
      }, timeout)
      return true
    } catch {
      return false
    }
  }

  return { isCopied, copyToClipboard }
}
