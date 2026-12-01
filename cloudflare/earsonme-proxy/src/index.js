/**
 * EarsOnMe fetch proxy.
 *
 * The app server (Tencent Cloud IP) is challenged by Cloudflare on every
 * earsonme.com path, while requests from Cloudflare's own network are not.
 * This Worker re-fetches an allowlisted subset of earsonme.com and returns the
 * raw HTML so the existing scrapers keep working unchanged.
 *
 * Required secret: PROXY_KEY — callers must send `x-proxy-key: <PROXY_KEY>`.
 */

const UPSTREAM = 'https://earsonme.com'

// Only the paths the app actually reads. Anything else is rejected so this
// cannot be used as a general-purpose open proxy.
const ALLOWED_PATHS = ['/podcasts', '/discover', '/api/episodes']

const UPSTREAM_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  referer: 'https://earsonme.com/',
}

function textResponse(status, message) {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function isAllowedPath(pathname) {
  return ALLOWED_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('method not allowed', {
        status: 405,
        headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' },
      })
    }

    if (!env.PROXY_KEY || request.headers.get('x-proxy-key') !== env.PROXY_KEY) {
      return textResponse(403, 'forbidden')
    }

    if (!isAllowedPath(url.pathname)) {
      return textResponse(404, 'not found')
    }

    const target = new URL(`${url.pathname}${url.search}`, UPSTREAM)

    let upstream
    try {
      upstream = await fetch(target, {
        method: request.method,
        headers: UPSTREAM_HEADERS,
        redirect: 'follow',
        // Do not cache challenge pages or personalized HTML at the edge.
        cf: { cacheEverything: false },
      })
    } catch (error) {
      return textResponse(502, `upstream fetch failed: ${String(error)}`)
    }

    const headers = new Headers()
    headers.set(
      'content-type',
      upstream.headers.get('content-type') ?? 'text/html; charset=utf-8',
    )
    headers.set('cache-control', 'no-store')
    headers.set('x-earsonme-proxy', '1')
    headers.set('x-earsonme-upstream-status', String(upstream.status))

    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers,
    })
  },
}
