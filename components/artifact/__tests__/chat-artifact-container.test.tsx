import { render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { ChatArtifactContainer } from '../chat-artifact-container'

vi.mock('@/lib/contexts/user-context', () => ({ useHasUser: () => false }))
vi.mock('@/components/ui/sidebar', () => ({
  SidebarTrigger: () => null,
  useSidebar: () => ({ open: false, isMobile: false })
}))
vi.mock('@/components/inspector/inspector-drawer', () => ({
  InspectorDrawer: () => null
}))
vi.mock('@/components/inspector/inspector-panel', () => ({
  InspectorPanel: () => null
}))
vi.mock('@/components/library/library-panel', () => ({
  LibraryPanel: () => null
}))
vi.mock('@/components/library/library-context', () => ({
  useLibrary: () => ({ isOpen: false })
}))
vi.mock('../artifact-context', () => ({
  useArtifact: () => ({ state: { isOpen: false } })
}))

describe('ChatArtifactContainer', () => {
  beforeAll(() => {
    vi.stubGlobal('localStorage', { getItem: () => null })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
  })

  it('mounts the chat once, so its state survives a breakpoint change', () => {
    render(
      <ChatArtifactContainer>
        <div data-testid="chat" />
      </ChatArtifactContainer>
    )

    expect(screen.getAllByTestId('chat')).toHaveLength(1)
  })
})
