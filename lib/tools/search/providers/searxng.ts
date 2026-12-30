import {
  SearchResultItem,
  SearchResults,
  SearXNGResponse,
  SearXNGResult
} from '@/lib/types'
import { addSiteOperators, filterByDomain } from '@/lib/utils/domain-filter'

import { BaseSearchProvider, SEARCH_TIMEOUT_MS } from './base'

export class SearXNGSearchProvider extends BaseSearchProvider {
  async search(
    query: string,
    maxResults: number = 10,
    searchDepth: 'basic' | 'advanced' = 'basic',
    includeDomains: string[] = [],
    excludeDomains: string[] = []
  ): Promise<SearchResults> {
    const apiUrl = process.env.SEARXNG_API_URL
    this.validateApiUrl(apiUrl, 'SEARXNG')

    try {
      // Construct the URL with query parameters
      const url = new URL(`${apiUrl}/search`)
      url.searchParams.append(
        'q',
        addSiteOperators(query, includeDomains, excludeDomains)
      )
      url.searchParams.append('format', 'json')
      url.searchParams.append('categories', 'general,images')

      // Apply search depth settings
      if (searchDepth === 'advanced') {
        url.searchParams.append('time_range', '')
        url.searchParams.append('safesearch', '0')
        url.searchParams.append('engines', 'google,bing,duckduckgo,wikipedia')
      } else {
        url.searchParams.append('time_range', 'year')
        url.searchParams.append('safesearch', '1')
        url.searchParams.append('engines', 'google,bing')
      }

      // Fetch results from SearXNG
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
      })

      if (!response.ok) {
        const errorText = await response.text()
        console.error(`SearXNG API error (${response.status}):`, errorText)
        throw this.createHttpError(response, 'SearXNG')
      }

      const data: SearXNGResponse = await response.json()

      // Not every engine honors `site:` operators
      const allowedResults = filterByDomain(
        data.results,
        includeDomains,
        excludeDomains
      )

      // Separate general results and image results, and limit to maxResults
      const generalResults = allowedResults
        .filter(result => !result.img_src)
        .slice(0, maxResults)
      const imageResults = allowedResults
        .filter(result => result.img_src)
        .slice(0, maxResults)

      // Format the results to match the expected SearchResults structure
      return {
        results: generalResults.map(
          (result: SearXNGResult): SearchResultItem => ({
            title: result.title,
            url: result.url,
            content: result.content
          })
        ),
        query,
        images: imageResults
          .map(result => {
            const imgSrc = result.img_src || ''
            if (imgSrc.startsWith('//')) return `${url.protocol}${imgSrc}`
            return imgSrc.startsWith('http') ? imgSrc : `${apiUrl}${imgSrc}`
          })
          .filter(Boolean),
        number_of_results: data.number_of_results
      }
    } catch (error) {
      console.error('SearXNG API error:', error)
      throw error
    }
  }
}
