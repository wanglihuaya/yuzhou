import { decodeHtmlEntities } from './sanitize'

export interface EarsOnMePodcastCard {
  uuid: string
  url: string
  title: string
  image: string
}

export interface EarsOnMePodcastDetail {
  uuid: string
  url: string
  title: string
  author: string
  description: string
  image: string
  numberOfEpisodes: number
  xiaoyuzhouPid?: string
}

export const EARSONME_GENRES = [
  '全部',
  '科技',
  '商业',
  '文化',
  '影视娱乐',
  '音乐',
  '知识',
  '情感生活',
  '新闻时事',
  '喜剧脱口秀',
  '故事纪实',
  '健康运动',
  '亲子',
  '艺术设计',
  '生活休闲',
  '体育',
  '宗教心灵',
] as const

export type EarsOnMeGenre = (typeof EARSONME_GENRES)[number]

export type EarsOnMeSort =
  | 'latest_episode_published_at'
  | 'subscription_count'
  | 'episode_count'

export const EARSONME_SORTS: Array<{ value: EarsOnMeSort; label: string }> = [
  { value: 'latest_episode_published_at', label: '最近更新' },
  { value: 'subscription_count', label: '粉丝量' },
  { value: 'episode_count', label: '集数' },
]

export interface EarsOnMeCatalogItem {
  uuid: string
  url: string
  title: string
  image: string
  genre: string
  subscriptionsText: string
  episodesText: string
  latestEpisodeTitle?: string
  latestEpisodeTime?: string
  featured?: boolean
}

export interface EarsOnMeCatalogResult {
  ok: boolean
  genre: string
  sort: EarsOnMeSort
  page: number
  totalCount: number
  hasNextPage: boolean
  items: EarsOnMeCatalogItem[]
  error?: string
}

const KNOWN_GENRE_SET = new Set<string>(
  EARSONME_GENRES.filter((item) => item !== '全部'),
)

const ORIGIN = 'https://earsonme.com'
const CACHE_TTL = 15 * 60 * 1000
const CACHE_LIMIT = 60

/**
 * earsonme.com challenges requests from the app server's datacenter IP, so
 * production fetches go through a Cloudflare Worker (see
 * cloudflare/earsonme-proxy). The Worker only serves GET requests with the
 * shared key and an allowlisted path.
 */
function earsOnMeProxy(): { base: string; key: string } | null {
  if (typeof process === 'undefined') {
    return null
  }
  const base = process.env.EARSONME_PROXY_URL?.trim()
  if (!base) {
    return null
  }
  return {
    base: base.replace(/\/+$/, ''),
    key: process.env.EARSONME_PROXY_KEY?.trim() ?? '',
  }
}

function earsOnMeUrl(pathAndQuery: string): string {
  const proxy = earsOnMeProxy()
  return proxy ? `${proxy.base}${pathAndQuery}` : `${ORIGIN}${pathAndQuery}`
}

const HTML_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseEarsOnMeSearchHtml(html: string): EarsOnMePodcastCard[] {
  const results: EarsOnMePodcastCard[] = []
  const seen = new Set<string>()
  const anchorPattern =
    /<a\b[^>]*href=["'](?:https?:\/\/earsonme\.com)?\/podcasts\/([A-Za-z0-9_-]+)["'][^>]*>([\s\S]*?)<\/a>/gi

  let match: RegExpExecArray | null
  while ((match = anchorPattern.exec(html)) !== null) {
    const uuid = match[1]
    if (!uuid || seen.has(uuid)) {
      continue
    }
    const inner = match[2]

    const titleSpanMatch =
      /<span\b[^>]*font-display[^>]*>([\s\S]*?)<\/span>/i.exec(inner)
    const imgAltMatch = /<img\b[^>]*alt=["']([^"']*)["']/i.exec(inner)
    const imgSrcMatch = /<img\b[^>]*src=["']([^"']+)["']/i.exec(inner)

    const title = titleSpanMatch
      ? stripTags(titleSpanMatch[1])
      : imgAltMatch
        ? decodeHtmlEntities(imgAltMatch[1]).trim()
        : ''
    if (!title) {
      continue
    }

    seen.add(uuid)
    results.push({
      uuid,
      url: `${ORIGIN}/podcasts/${uuid}`,
      title,
      image: imgSrcMatch ? decodeHtmlEntities(imgSrcMatch[1]).trim() : '',
    })
  }

  return results
}

function parseFormattedInteger(raw: string | undefined): number {
  if (!raw) return 0
  const parsed = Number.parseInt(raw.replace(/,/g, ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function extractTagTexts(fragment: string, tagName: 'span' | 'dt' | 'dd'): string[] {
  const regex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'gi')
  const texts: string[] = []
  let match: RegExpExecArray | null
  while ((match = regex.exec(fragment)) !== null) {
    const cleaned = stripTags(match[1])
    if (cleaned) {
      texts.push(cleaned)
    }
  }
  return texts
}

export function parseEarsOnMeCatalogHtml(
  html: string,
  options: { genre: string; sort: EarsOnMeSort; page: number },
): EarsOnMeCatalogResult {
  const totalMatch =
    /共\s*<span[^>]*>\s*([\d,]+)\s*<\/span>\s*档/i.exec(html) ??
    /播客陈列馆[\s\S]{0,120}?共\s*([\d,]+)\s*档/i.exec(html)
  const totalCount = parseFormattedInteger(totalMatch?.[1])

  const items: EarsOnMeCatalogItem[] = []
  const seen = new Set<string>()
  const articlePattern = /<article\b[^>]*>([\s\S]*?)<\/article>/gi

  let articleMatch: RegExpExecArray | null
  while ((articleMatch = articlePattern.exec(html)) !== null) {
    const block = articleMatch[1]
    const podcastAnchorMatch =
      /<a\b[^>]*href=["'](?:https?:\/\/earsonme\.com)?\/podcasts\/([A-Za-z0-9_-]+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(
        block,
      )
    const uuid = podcastAnchorMatch?.[1]
    if (!uuid || seen.has(uuid)) {
      continue
    }

    const imgSrcMatch = /<img\b[^>]*src=["']([^"']+)["']/i.exec(block)
    const imgAltMatch = /<img\b[^>]*alt=["']([^"']*)["']/i.exec(block)
    const h2LinkMatch =
      /<h2\b[^>]*>[\s\S]*?<a\b[^>]*href=["'](?:https?:\/\/earsonme\.com)?\/podcasts\/[A-Za-z0-9_-]+["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/i.exec(
        block,
      )
    const displaySpanMatch =
      /<span\b[^>]*font-display[^>]*>([\s\S]*?)<\/span>/i.exec(block)

    const title = h2LinkMatch
      ? stripTags(h2LinkMatch[1])
      : displaySpanMatch
        ? stripTags(displaySpanMatch[1])
        : imgAltMatch
          ? decodeHtmlEntities(imgAltMatch[1]).trim()
          : ''

    if (!title) {
      continue
    }

    const spanTexts = extractTagTexts(block, 'span')
    let itemGenre = options.genre !== '全部' ? options.genre : ''
    let subscriptionsText = ''
    let episodesText = ''

    for (const text of spanTexts) {
      if (KNOWN_GENRE_SET.has(text)) {
        itemGenre = text
      } else if (!subscriptionsText && /\d[\d.,万kKmM]*\s*订阅/.test(text)) {
        subscriptionsText = text
      } else if (!episodesText && /\d[\d,]*\s*期/.test(text)) {
        episodesText = text
      }
    }

    const featured = Boolean(h2LinkMatch)
    if (featured) {
      const dtList = extractTagTexts(block, 'dt')
      const ddList = extractTagTexts(block, 'dd')
      for (let i = 0; i < dtList.length; i += 1) {
        const dt = dtList[i]
        const dd = ddList[i] ?? ''
        if (!dd) continue
        if (dt.includes('订阅') && !subscriptionsText) {
          subscriptionsText = dd.includes('订阅') ? dd : `${dd} 订阅`
        } else if (dt.includes('单集') && !episodesText) {
          episodesText = dd.includes('期') ? dd : `${dd} 期`
        }
      }
    }

    const epAnchorMatch =
      /<a\b[^>]*href=["'](?:https?:\/\/earsonme\.com)?\/episodes\/[A-Za-z0-9_-]+["'][^>]*>([\s\S]*?)<\/a>/i.exec(
        block,
      )
    let latestEpisodeTitle: string | undefined
    let latestEpisodeTime: string | undefined
    if (epAnchorMatch) {
      const epRawText = stripTags(epAnchorMatch[1])
      const timeHit = /·\s*([^·]+)$/.exec(epRawText)
      if (timeHit) {
        latestEpisodeTime = timeHit[1].trim()
        latestEpisodeTitle = epRawText.slice(0, timeHit.index).trim()
      } else if (epRawText) {
        latestEpisodeTitle = epRawText
      }
    }

    seen.add(uuid)
    items.push({
      uuid,
      url: `${ORIGIN}/podcasts/${uuid}`,
      title,
      image: imgSrcMatch ? decodeHtmlEntities(imgSrcMatch[1]).trim() : '',
      genre: itemGenre,
      subscriptionsText,
      episodesText,
      latestEpisodeTitle,
      latestEpisodeTime,
      featured,
    })
  }

  const nextPage = options.page + 1
  const hasNextPage = new RegExp(
    `(?:[?&]|&amp;)page=${nextPage}(?:["'&#]|\\b)`,
    'i',
  ).test(html)

  return {
    ok: items.length > 0 || totalCount === 0,
    genre: options.genre,
    sort: options.sort,
    page: options.page,
    totalCount,
    hasNextPage,
    items,
  }
}

function readAuthors(raw: unknown): string {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  const names = list
    .map((entry) => {
      if (typeof entry === 'string') {
        return entry.trim()
      }
      if (entry && typeof entry === 'object') {
        const name = (entry as { name?: unknown }).name
        return typeof name === 'string' ? name.trim() : ''
      }
      return ''
    })
    .filter(Boolean)

  return Array.from(new Set(names)).join(' / ')
}

function findPodcastSeriesLd(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') {
    return null
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findPodcastSeriesLd(item)
      if (hit) return hit
    }
    return null
  }
  const obj = node as Record<string, unknown>
  if (obj['@type'] === 'PodcastSeries') {
    return obj
  }
  if (Array.isArray(obj['@graph'])) {
    return findPodcastSeriesLd(obj['@graph'])
  }
  return null
}

export function parseEarsOnMePodcastHtml(
  html: string,
  uuid: string,
): EarsOnMePodcastDetail | null {
  const pidMatch =
    /(?:https?:\/\/)?(?:www\.)?xiaoyuzhoufm\.(?:com|dev)\/podcast\/([0-9a-zA-Z]{24})/i.exec(
      html,
    )
  const xiaoyuzhouPid = pidMatch?.[1]

  let series: Record<string, unknown> | null = null
  const ldPattern =
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let match: RegExpExecArray | null
  while ((match = ldPattern.exec(html)) !== null) {
    try {
      const parsed: unknown = JSON.parse(match[1])
      const hit = findPodcastSeriesLd(parsed)
      if (hit) {
        series = hit
        break
      }
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  }

  if (!series && !xiaoyuzhouPid) {
    return null
  }

  const rawImage = series?.image
  const image =
    typeof rawImage === 'string'
      ? rawImage
      : rawImage && typeof rawImage === 'object'
        ? String((rawImage as { url?: unknown }).url ?? '')
        : ''

  const count = Number(series?.numberOfEpisodes)

  return {
    uuid,
    url: `${ORIGIN}/podcasts/${uuid}`,
    title: typeof series?.name === 'string' ? series.name.trim() : '',
    author: readAuthors(series?.author),
    description:
      typeof series?.description === 'string' ? series.description.trim() : '',
    image: image.trim(),
    numberOfEpisodes: Number.isFinite(count) && count > 0 ? count : 0,
    xiaoyuzhouPid,
  }
}

const searchCache = new Map<
  string,
  { at: number; items: EarsOnMePodcastCard[] }
>()
const searchInFlight = new Map<string, Promise<EarsOnMePodcastCard[]>>()

const detailCache = new Map<
  string,
  { at: number; detail: EarsOnMePodcastDetail | null }
>()
const detailInFlight = new Map<
  string,
  Promise<EarsOnMePodcastDetail | null>
>()

function readLru<T>(
  map: Map<string, { at: number; value: T }>,
  key: string,
): T | undefined {
  const hit = map.get(key)
  if (!hit) return undefined
  if (Date.now() - hit.at >= CACHE_TTL) {
    map.delete(key)
    return undefined
  }
  map.delete(key)
  map.set(key, hit)
  return hit.value
}

async function fetchHtmlWithRetry(url: string): Promise<string | null> {
  const proxy = earsOnMeProxy()
  const headers = proxy
    ? { ...HTML_HEADERS, 'x-proxy-key': proxy.key }
    : HTML_HEADERS

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) {
        return await response.text()
      }
      await response.body?.cancel()
      if ((response.status === 503 || response.status === 429) && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 400))
        continue
      }
      return null
    } catch {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 300))
        continue
      }
      return null
    }
  }
  return null
}

export async function searchEarsOnMePodcasts(
  query: string,
): Promise<EarsOnMePodcastCard[]> {
  const term = query.trim()
  if (!term) {
    return []
  }

  const key = term.toLowerCase()
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    searchCache.delete(key)
    searchCache.set(key, hit)
    return hit.items
  }

  const pending = searchInFlight.get(key)
  if (pending) {
    return pending
  }

  const promise = (async () => {
    const html = await fetchHtmlWithRetry(
      earsOnMeUrl(`/discover?search=${encodeURIComponent(term)}`),
    )
    if (!html) {
      return []
    }
    const items = parseEarsOnMeSearchHtml(html)
    if (searchCache.size >= CACHE_LIMIT) {
      const oldest = searchCache.keys().next().value
      if (oldest !== undefined) searchCache.delete(oldest)
    }
    searchCache.set(key, { at: Date.now(), items })
    return items
  })().finally(() => {
    searchInFlight.delete(key)
  })

  searchInFlight.set(key, promise)
  return promise
}

export async function fetchEarsOnMePodcastDetail(
  uuid: string,
): Promise<EarsOnMePodcastDetail | null> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(uuid)) {
    return null
  }

  const hit = detailCache.get(uuid)
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    detailCache.delete(uuid)
    detailCache.set(uuid, hit)
    return hit.detail
  }

  const pending = detailInFlight.get(uuid)
  if (pending) {
    return pending
  }

  const promise = (async () => {
    const html = await fetchHtmlWithRetry(earsOnMeUrl(`/podcasts/${uuid}`))
    if (!html) {
      return null
    }
    const detail = parseEarsOnMePodcastHtml(html, uuid)
    if (detailCache.size >= CACHE_LIMIT) {
      const oldest = detailCache.keys().next().value
      if (oldest !== undefined) detailCache.delete(oldest)
    }
    detailCache.set(uuid, { at: Date.now(), detail })
    return detail
  })().finally(() => {
    detailInFlight.delete(uuid)
  })

  detailInFlight.set(uuid, promise)
  return promise
}

const catalogCache = new Map<
  string,
  { at: number; value: EarsOnMeCatalogResult }
>()
const catalogInFlight = new Map<string, Promise<EarsOnMeCatalogResult>>()

export async function fetchEarsOnMeCatalog(options: {
  genre?: string
  sort?: EarsOnMeSort
  page?: number
}): Promise<EarsOnMeCatalogResult> {
  const genre =
    options.genre && EARSONME_GENRES.includes(options.genre as EarsOnMeGenre)
      ? options.genre
      : '全部'
  const sort: EarsOnMeSort =
    options.sort === 'subscription_count' || options.sort === 'episode_count'
      ? options.sort
      : 'latest_episode_published_at'
  const page =
    typeof options.page === 'number' && Number.isFinite(options.page) && options.page >= 1
      ? Math.floor(options.page)
      : 1

  const key = `${genre}:${sort}:${page}`
  const hit = readLru(catalogCache, key)
  if (hit) {
    return hit
  }

  const pending = catalogInFlight.get(key)
  if (pending) {
    return pending
  }

  const query = new URLSearchParams()
  query.set('sort', sort)
  if (genre !== '全部') {
    query.set('genre', genre)
  }
  if (page > 1) {
    query.set('page', String(page))
  }
  const url = earsOnMeUrl(`/podcasts?${query.toString()}`)

  const promise = (async (): Promise<EarsOnMeCatalogResult> => {
    const html = await fetchHtmlWithRetry(url)
    if (!html) {
      return {
        ok: false,
        genre,
        sort,
        page,
        totalCount: 0,
        hasNextPage: false,
        items: [],
        error: 'EarsOnMe 分类页面暂时无法访问，请稍后重试。',
      }
    }

    const parsed = parseEarsOnMeCatalogHtml(html, { genre, sort, page })
    if (parsed.ok) {
      if (catalogCache.size >= CACHE_LIMIT) {
        const oldest = catalogCache.keys().next().value
        if (oldest !== undefined) catalogCache.delete(oldest)
      }
      catalogCache.set(key, { at: Date.now(), value: parsed })
    }
    return parsed
  })().finally(() => {
    catalogInFlight.delete(key)
  })

  catalogInFlight.set(key, promise)
  return promise
}
