import { isIPv4, isIPv6 } from 'node:net'

/** Loopback, RFC 1918, carrier-grade NAT (used by private overlays) and link-local. */
function privateAddress(host: string) {
  if (isIPv4(host)) {
    const [a, b] = host.split('.').map(Number)
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
  }
  return isIPv6(host) && (host === '::1' || /^f[cd]/i.test(host) || /^fe[89ab]/i.test(host))
}

/** Returns the origin. Plain http is only for literal private addresses, where a name cannot be redirected elsewhere. */
export function hostOrigin(input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || input.length > 512) throw Error('HOST_ADDRESS_INVALID')
  const text = input.trim()
  let url: URL
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'http://' + text) } catch { throw Error('HOST_ADDRESS_INVALID') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      !['', '/', '/v1', '/v1/'].includes(url.pathname) || ['0.0.0.0', '[::]'].includes(url.hostname))
    throw Error('HOST_ADDRESS_INVALID')
  if (url.protocol === 'http:' && !privateAddress(url.hostname.replace(/^\[|\]$/g, ''))) throw Error('HOST_ADDRESS_PUBLIC')
  return url.origin
}
