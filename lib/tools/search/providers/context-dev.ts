import { SearchResults } from '@/lib/types'
import { sanitizeUrl } from '@/lib/utils'
import { normalizeDomains } from '@/lib/utils/domain-filter'

import { BaseSearchProvider, SEARCH_TIMEOUT_MS } from './base'

interface ContextDevSearchResult {
  url?: string
  title?: string
  description?: string
}

export class ContextDevSearchProvider extends BaseSearchProvider {
  async search(
    query: string,
    maxResults: number = 10,
    _searchDepth: 'basic' | 'advanced' = 'basic',
    includeDomains: string[] = [],
    excludeDomains: string[] = []
  ): Promise<SearchResults> {
    const apiKey = process.env.CONTEXT_DEV_API_KEY
    this.validateApiKey(apiKey, 'CONTEXT_DEV')

    const validIncludeDomains = normalizeDomains(includeDomains)
    const validExcludeDomains = normalizeDomains(excludeDomains)
    const limit = Math.min(Math.max(maxResults, 1), 100)

    const index: Record<string, unknown> = { id: 'web' }
    if (validIncludeDomains.length > 0) {
      index.includeDomains = validIncludeDomains
    }
    if (validExcludeDomains.length > 0) {
      index.excludeDomains = validExcludeDomains
    }

    const response = await fetch('https://api.context.dev/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        query,
        limit,
        index
      }),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
    })

    if (!response.ok) {
      console.error(
        `Context.dev API error: ${response.status} ${response.statusText}`
      )
      throw this.createHttpError(response, 'Context.dev')
    }

    const data = await response.json()
    const rawResults = Array.isArray(data?.results)
      ? (data.results as ContextDevSearchResult[])
      : []

    const results = rawResults
      .filter(
        (item): item is Required<Pick<ContextDevSearchResult, 'url' | 'description'>> & ContextDevSearchResult =>
          typeof item?.url === 'string' &&
          item.url.length > 0 &&
          typeof item?.description === 'string' &&
          item.description.length > 0
      )
      .slice(0, maxResults)
      .map(item => ({
        title: item.title ?? '',
        url: sanitizeUrl(item.url),
        content: item.description
      }))

    return {
      results,
      query,
      images: [],
      number_of_results: results.length
    }
  }
}
