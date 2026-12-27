// Bare labels are dropped: Tavily rejects the whole request when every entry of
// a domain list lacks a valid suffix, and they match no hostname. Entries are
// first resolved to an ASCII hostname so internationalized domains survive.
const VALID_DOMAIN_PATTERN = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/
const SCHEME_PREFIX_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i

const toAsciiHostname = (domain: string): string => {
  try {
    // Strip a URL scheme before prepending https:// so entries like
    // `https://example.com` resolve to the host instead of `https`, and drop
    // the root dot on FQDNs like `example.com.` so the suffix survives.
    const bare = domain.trim().replace(SCHEME_PREFIX_PATTERN, '')
    return new URL(`https://${bare}`).hostname.replace(/\.$/, '')
  } catch {
    return ''
  }
}

export const normalizeDomains = (domains: string[]) =>
  domains.map(toAsciiHostname).filter(domain => {
    const suffix = domain.split('.').at(-1) ?? ''
    return (
      VALID_DOMAIN_PATTERN.test(domain) &&
      suffix.length >= 2 &&
      !/^\d+$/.test(suffix)
    )
  })

const toBaseDomains = (domains: string[]) =>
  normalizeDomains(domains).map(domain => domain.replace(/^\*\./, ''))

const matchesDomain = (hostname: string, domain: string) =>
  hostname === domain || hostname.endsWith(`.${domain}`)

/** Keep results on an included domain, or a subdomain, and off excluded ones. */
export function filterByDomain<T extends { url: string }>(
  results: T[],
  includeDomains: string[],
  excludeDomains: string[]
): T[] {
  const included = toBaseDomains(includeDomains)
  const excluded = toBaseDomains(excludeDomains)
  if (included.length === 0 && excluded.length === 0) return results

  return results.filter(({ url }) => {
    if (!URL.canParse(url)) return false
    const { hostname } = new URL(url)
    return (
      (included.length === 0 ||
        included.some(domain => matchesDomain(hostname, domain))) &&
      !excluded.some(domain => matchesDomain(hostname, domain))
    )
  })
}

/** Express domain filters as `site:` operators in the query text. */
export function addSiteOperators(
  query: string,
  includeDomains: string[],
  excludeDomains: string[]
): string {
  const included = toBaseDomains(includeDomains).map(d => `site:${d}`)
  const excluded = toBaseDomains(excludeDomains).map(d => `-site:${d}`)
  const includeTerm =
    included.length > 1 ? `(${included.join(' OR ')})` : included[0]

  return [query, includeTerm, ...excluded].filter(Boolean).join(' ')
}
