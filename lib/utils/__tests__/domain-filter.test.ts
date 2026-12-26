import { describe, expect, it } from 'vitest'

import { addSiteOperators, filterByDomain } from '../domain-filter'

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
})
