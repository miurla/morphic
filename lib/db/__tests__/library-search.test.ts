import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { withRLS } from '@/lib/db/with-rls'

import { searchLibraryFiles, searchNotes } from '../actions'

vi.mock('@/lib/db/with-rls', () => ({
  withOptionalRLS: vi.fn(),
  withRLS: vi.fn()
}))

const dialect = new PgDialect()

function mockSearchQuery() {
  const limit = vi.fn().mockResolvedValue([])
  const orderBy = vi.fn().mockReturnValue({ limit })
  const where = vi.fn().mockReturnValue({ orderBy })
  const from = vi.fn().mockReturnValue({ where })
  const select = vi.fn().mockReturnValue({ from })

  vi.mocked(withRLS).mockImplementation(async (_userId, callback) =>
    callback({ select } as never)
  )

  return { where, limit }
}

describe.each([
  { name: 'searchNotes', search: searchNotes, column: 'title' },
  { name: 'searchLibraryFiles', search: searchLibraryFiles, column: 'filename' }
])('$name', ({ search, column }) => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['  100%  ', '%100\\%%'],
    ['my_config.txt', '%my\\_config.txt%'],
    ['a\\b', '%a\\\\b%'],
    ['C#', '%C#%']
  ])(
    'binds %j as a literal substring before limiting results',
    async (query, pattern) => {
      const { where, limit } = mockSearchQuery()

      await search('user-1', query, { limit: 12 })

      const rendered = dialect.sqlToQuery(where.mock.calls[0][0])
      expect(rendered.sql).toContain(`"${column}" ilike`)
      expect(rendered.params).toEqual(['user-1', pattern])
      expect(limit).toHaveBeenCalledWith(12)
    }
  )
})
