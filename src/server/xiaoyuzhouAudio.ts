/**
 * Looks up the direct audio URL of a public episode from its page, for the
 * server-side transcription retry. Mirrors the allow-list of `/api/download`:
 * only Xiaoyuzhou's own CDNs are ever fetched.
 */

const PAGE_ORIGIN = 'https://www.xiaoyuzhoufm.com'

const AUDIO_HOST_PATTERNS = [
  /(^|\.)xyzcdn\.net$/i,
  /(^|\.)xiaoyuzhoufm\.com$/i,
]

const PAGE_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
}

export function isAllowedAudioUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      AUDIO_HOST_PATTERNS.some((pattern) => pattern.test(url.hostname))
    )
  } catch {
    return false
  }
}

/** The audio URL of episode `eid`, or null when the page cannot be read. */
export async function resolveEpisodeAudio(eid: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(eid)) {
    return null
  }

  try {
    const response = await fetch(`${PAGE_ORIGIN}/episode/${eid}`, {
      headers: PAGE_HEADERS,
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      return null
    }
    const html = await response.text()
    const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
    if (!match) {
      return null
    }
    const next = JSON.parse(match[1]) as {
      props?: { pageProps?: Record<string, unknown> }
    }
    const episode = next.props?.pageProps?.episode as
      | { enclosure?: { url?: unknown } }
      | undefined
    const url = episode?.enclosure?.url
    return typeof url === 'string' && isAllowedAudioUrl(url) ? url : null
  } catch {
    return null
  }
}
