import { describe, expect, it } from 'vitest'

import {
  addSiteOperators,
  filterByDomain,
  normalizeDomains
} from '../domain-filter'

const toResults = (...hosts: string[]) =>
  hosts.map(host => ({ url: `https://${host}/page` }))

describe('filterByDomain', () => {
  it('matches a domain and its subdomains but not lookalikes', () => {
    const results = toResults('x.com', 'www.x.com', 'netflix.com', 'x.com.test')

    expect(filterByDomain(results, ['x.com'], [])).toEqual(
      toResults('x.com', 'www.x.com')
    )
    expect(filterByDomain(results, [], ['x.com'])).toEqual(
      toResults('netflix.com', 'x.com.test')
    )
  })

  it('applies exclusions within included domains', () => {
    const results = toResults('example.com', 'forum.example.com', 'other.com')

    expect(
      filterByDomain(results, ['*.Example.com'], ['forum.example.com'])
    ).toEqual(toResults('example.com'))
  })

  it('returns every result when no usable domain is given', () => {
    const results = [...toResults('example.com'), { url: 'not a url' }]

    expect(filterByDomain(results, ['wikipedia'], [''])).toBe(results)
  })

  it('drops unparseable URLs while filtering', () => {
    expect(filterByDomain([{ url: 'not a url' }], [], ['x.com'])).toEqual([])
  })
})

describe('addSiteOperators', () => {
  it('leaves an unfiltered query alone', () => {
    expect(addSiteOperators('owls', [], [])).toBe('owls')
  })

  it('combines included and excluded domains', () => {
    expect(addSiteOperators('owls', ['a.com'], [])).toBe('owls site:a.com')
    expect(
      addSiteOperators('owls', ['a.com', 'b.com'], ['c.a.com', 'd.b.com'])
    ).toBe('owls (site:a.com OR site:b.com) -site:c.a.com -site:d.b.com')
  })

  it('adds site operators for URL entries and trailing-dot exclusions', () => {
    expect(
      addSiteOperators(
        'owls',
        ['https://example.com'],
        ['other.net.', 'http://spam.org/path']
      )
    ).toBe('owls site:example.com -site:other.net -site:spam.org')
  })
})

describe('domain filter input normalization', () => {
  const results = toResults(
    'example.com',
    'docs.example.com',
    'other.net',
    'example.com.test'
  )

  it('normalizes scheme-prefixed entries in domain lists', () => {
    expect(
      normalizeDomains([
        'https://Example.COM',
        'http://sub.example.org/docs',
        'https://*.Example.COM'
      ])
    ).toEqual(['example.com', 'sub.example.org', '*.example.com'])
  })

  it('normalizes trailing-dot FQDNs and still drops bare labels', () => {
    expect(normalizeDomains(['arxiv.org.', 'https://edu', 'https://'])).toEqual(
      ['arxiv.org']
    )
  })

  it('ignores non-string entries instead of throwing', () => {
    for (const entry of [
      null,
      undefined,
      123,
      {},
      ['x.com'],
      true,
      Symbol('x')
    ]) {
      const domains = [entry, 'example.com'] as unknown as string[]
      expect(normalizeDomains(domains)).toEqual(['example.com'])
      expect(addSiteOperators('owls', domains, [])).toBe(
        'owls site:example.com'
      )
      expect(filterByDomain(results, domains, [])).toEqual(
        toResults('example.com', 'docs.example.com')
      )
    }
  })

  it('filters results by included URL entries', () => {
    expect(filterByDomain(results, ['https://example.com'], [])).toEqual([
      toResults('example.com', 'docs.example.com')[0],
      toResults('example.com', 'docs.example.com')[1]
    ])
  })

  it('filters results by excluded URL and trailing-dot entries', () => {
    expect(
      filterByDomain(results, [], ['https://example.com', 'other.net.'])
    ).toEqual(toResults('example.com.test'))
  })
})
