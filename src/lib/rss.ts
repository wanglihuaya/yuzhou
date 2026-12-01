import { createServerFn } from '@tanstack/react-start'

import {
  fetchEarsOnMePodcastDetail,
  searchEarsOnMePodcasts,
} from './earsonme'
import { htmlToText } from './format'
import { decodeHtmlEntities, sanitizeHtml } from './sanitize'
import { searchEpisodes } from './search'
import { resolveXiaoyuzhou } from './xiaoyuzhou'

export type RssSourceChannel =
  | 'rss'
  | 'rss-alt'
  | 'earsonme'
  | 'xiaoyuzhou'
  | 'itunes'
  | 'ximalaya'
  | 'browser'

export interface RssEpisode {
  id: string
  title: string
  description: string
  shownotes: string
  pubDate: string
  duration: number
  audioUrl: string
  audioExt: string
  audioSize: number
  audioType: string
  imageUrl: string
  link: string
  xiaoyuzhouEid?: string
}

export interface RssPodcast {
  xmlUrl: string
  title: string
  author: string
  description: string
  imageUrl: string
  link: string
  xiaoyuzhouPid?: string
  episodes: RssEpisode[]
  totalEpisodes: number
  resolvedVia?: RssSourceChannel
  resolvedFeedUrl?: string
}

export interface RssResolveInput {
  url: string
  title?: string
  xiaoyuzhouPid?: string
  resolvedFeedUrl?: string
  force?: boolean
}

export type RssResolveResult =
  | { ok: true; data: RssPodcast }
  | { ok: false; error: string }

const RETRYABLE_STATUSES = new Set([401, 403, 406, 429, 503])

const MAX_FEED_BYTES = 5 * 1024 * 1024
const MAX_EPISODES = 40
const SERVER_CACHE_TTL = 15 * 60 * 1000
const SERVER_CACHE_LIMIT = 100

const MIME_TO_EXT: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
  'audio/webm': 'webm',
}

const AUDIO_EXTS = new Set([
  'mp3',
  'm4a',
  'wav',
  'ogg',
  'flac',
  'aac',
  'opus',
  'webm',
])

function buildHeaderProfiles(target: URL): Array<Record<string, string>> {
  const host = target.hostname.toLowerCase()
  const referer =
    /(^|\.)xyzfm\.space$/i.test(host) || /(^|\.)xiaoyuzhoufm\./i.test(host)
      ? 'https://www.xiaoyuzhoufm.com/'
      : /(^|\.)ximalaya\.com$/i.test(host)
        ? 'https://www.ximalaya.com/'
        : `${target.origin}/`

  return [
    {
      'user-agent': 'Podcasts/1690.10 CFNetwork/1496.0.7 Darwin/23.5.0',
      accept: 'application/rss+xml, application/xml, text/xml, */*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    {
      'user-agent': 'Overcast/3.0 (+http://overcast.fm/; feed parser)',
      accept: 'application/rss+xml, application/xml, text/xml, */*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    {
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      accept:
        'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      referer,
    },
  ]
}

export function isSafeFeedUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return false
  }

  // Reject IPv6 loopback / link-local / unique-local addresses.
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return false
    }
  }

  // Reject private / loopback / link-local / CGNAT IPv4 addresses.
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return false
    }
  }

  return true
}

function normalizeTitleForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[｜]/g, '|')
    .replace(/[：]/g, ':')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/[【]/g, '[')
    .replace(/[】]/g, ']')
    .replace(/[《》「」『』“”"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function mainTitlePart(normalized: string): string {
  return normalized
    .split(/\s*(?:\||:| - |—|–|\(|\[)\s*/)[0]
    .trim()
}

export function isMatchingPodcastTitle(
  candidate: string,
  target: string,
): boolean {
  const a = normalizeTitleForMatch(candidate)
  const b = normalizeTitleForMatch(target)
  if (!a || !b) {
    return false
  }
  if (a === b) {
    return true
  }
  const aMain = mainTitlePart(a)
  const bMain = mainTitlePart(b)
  if (aMain.length >= 2 && bMain.length >= 2 && aMain === bMain) {
    return true
  }
  return false
}

function unwrapCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
}

function textFromTag(xml: string, tag: string): string {
  const escaped = tag.replace(/:/g, '\\:')
  const match = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`,
    'i',
  ).exec(xml)
  if (!match) {
    return ''
  }
  const inner = unwrapCdata(match[1])
  return decodeHtmlEntities(inner).trim()
}

function rawTagContent(xml: string, tag: string): string {
  const escaped = tag.replace(/:/g, '\\:')
  const match = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`,
    'i',
  ).exec(xml)
  if (!match) {
    return ''
  }
  return unwrapCdata(match[1]).trim()
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const pattern =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(raw)) !== null) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(
      match[2] ?? match[3] ?? '',
    ).trim()
  }
  return attrs
}

function attrFromTag(xml: string, tag: string, attr: string): string {
  const escaped = tag.replace(/:/g, '\\:')
  const match = new RegExp(`<${escaped}\\b([^>]*)/?>`, 'i').exec(xml)
  if (!match) {
    return ''
  }
  const attrs = parseAttributes(match[1])
  return attrs[attr.toLowerCase()] ?? ''
}

function parseDuration(raw: string): number {
  const value = raw.trim()
  if (!value) {
    return 0
  }
  if (/^\d+(\.\d+)?$/.test(value)) {
    return Math.round(Number(value))
  }
  const parts = value.split(':').map((part) => Number(part))
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return 0
  }
  if (parts.length === 3) {
    return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2])
  }
  if (parts.length === 2) {
    return Math.round(parts[0] * 60 + parts[1])
  }
  return 0
}

function normalizePubDate(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }
  const ms = Date.parse(trimmed)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : trimmed
}

function audioExtFrom(url: string, mime: string): string {
  try {
    const path = new URL(url).pathname.toLowerCase()
    const match = /\.([a-z0-9]{2,5})$/.exec(path)
    if (match && AUDIO_EXTS.has(match[1])) {
      return match[1]
    }
  } catch {
    // Fallback to MIME.
  }
  return MIME_TO_EXT[mime.toLowerCase()] ?? 'mp3'
}

function safeHttpUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? parsed.toString()
      : ''
  } catch {
    return ''
  }
}

function extractXiaoyuzhouId(
  kind: 'podcast' | 'episode',
  ...candidates: string[]
): string | undefined {
  const re = new RegExp(
    `xiaoyuzhoufm\\.(?:com|dev)\\/${kind}\\/([0-9a-zA-Z]{24})`,
    'i',
  )
  for (const candidate of candidates) {
    const match = re.exec(candidate)
    if (match) {
      return match[1]
    }
  }
  return undefined
}

function stripTagsToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|h[1-6]|blockquote)\s*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function parseRssXml(xml: string, xmlUrl: string): RssPodcast | null {
  const cleaned = xml.replace(/^\uFEFF/, '').trim()
  if (!cleaned) {
    return null
  }

  const isAtom = /<feed\b/i.test(cleaned) && !/<channel\b/i.test(cleaned)
  if (!isAtom && !/<rss\b/i.test(cleaned) && !/<channel\b/i.test(cleaned)) {
    return null
  }

  const itemTag = isAtom ? 'entry' : 'item'
  const firstItemIndex = cleaned.search(new RegExp(`<${itemTag}\\b`, 'i'))
  const headerXml =
    firstItemIndex >= 0 ? cleaned.slice(0, firstItemIndex) : cleaned

  const title = textFromTag(headerXml, 'title') || '未命名播客'
  const rawDescription =
    rawTagContent(headerXml, 'itunes:summary') ||
    rawTagContent(headerXml, 'description') ||
    rawTagContent(headerXml, 'subtitle')
  const description = stripTagsToText(rawDescription)
  const author =
    textFromTag(headerXml, 'itunes:author') ||
    textFromTag(headerXml, 'author') ||
    textFromTag(headerXml, 'dc:creator')

  const imageBlock =
    /<image\b[^>]*>([\s\S]*?)<\/image>/i.exec(headerXml)?.[1] ?? ''
  const imageUrl = safeHttpUrl(
    attrFromTag(headerXml, 'itunes:image', 'href') ||
      textFromTag(imageBlock, 'url') ||
      textFromTag(headerXml, 'logo') ||
      textFromTag(headerXml, 'icon'),
  )

  const channelLink = safeHttpUrl(
    textFromTag(headerXml, 'link') || attrFromTag(headerXml, 'link', 'href'),
  )

  const itemMatches = [
    ...cleaned.matchAll(
      new RegExp(`<${itemTag}\\b[^>]*>([\\s\\S]*?)<\\/${itemTag}>`, 'gi'),
    ),
  ]

  const episodes: RssEpisode[] = []
  for (const match of itemMatches.slice(0, MAX_EPISODES)) {
    const block = match[1]
    const epTitle = textFromTag(block, 'title') || '未命名单集'
    const guid = textFromTag(block, 'guid') || textFromTag(block, 'id')
    const epLink = safeHttpUrl(
      textFromTag(block, 'link') || attrFromTag(block, 'link', 'href'),
    )

    const encMatch = /<enclosure\b([^>]*)\/?>/i.exec(block)
    const encAttrs = encMatch ? parseAttributes(encMatch[1]) : {}
    let audioUrl = safeHttpUrl(encAttrs.url ?? '')
    let audioSize = Number(encAttrs.length)
    let audioType = encAttrs.type ?? ''

    if (!audioUrl && isAtom) {
      const linkMatches = [...block.matchAll(/<link\b([^>]*)\/?>/gi)]
      for (const lm of linkMatches) {
        const la = parseAttributes(lm[1])
        if (la.rel === 'enclosure' && la.href) {
          audioUrl = safeHttpUrl(la.href)
          audioSize = Number(la.length)
          audioType = la.type ?? ''
          break
        }
      }
    }

    const contentRaw =
      rawTagContent(block, 'content:encoded') ||
      rawTagContent(block, 'content') ||
      rawTagContent(block, 'description') ||
      rawTagContent(block, 'itunes:summary')

    const shownotes = sanitizeHtml(contentRaw)
    const epDesc = stripTagsToText(
      rawTagContent(block, 'itunes:subtitle') ||
        rawTagContent(block, 'description') ||
        contentRaw,
    )

    const epImage =
      safeHttpUrl(attrFromTag(block, 'itunes:image', 'href')) || imageUrl

    const pubDate = normalizePubDate(
      textFromTag(block, 'pubDate') ||
        textFromTag(block, 'published') ||
        textFromTag(block, 'updated'),
    )

    const duration = parseDuration(textFromTag(block, 'itunes:duration'))
    const audioExt = audioUrl ? audioExtFrom(audioUrl, audioType) : 'mp3'

    const id =
      guid || epLink || audioUrl || `${epTitle}-${pubDate || episodes.length}`

    episodes.push({
      id,
      title: epTitle,
      description: epDesc,
      shownotes,
      pubDate,
      duration,
      audioUrl,
      audioExt,
      audioSize: Number.isFinite(audioSize) && audioSize > 0 ? audioSize : 0,
      audioType,
      imageUrl: epImage,
      link: epLink,
      xiaoyuzhouEid: extractXiaoyuzhouId('episode', epLink, guid),
    })
  }

  return {
    xmlUrl,
    title,
    author,
    description,
    imageUrl,
    link: channelLink,
    xiaoyuzhouPid: extractXiaoyuzhouId('podcast', channelLink),
    episodes,
    totalEpisodes: itemMatches.length,
  }
}

const serverFeedCache = new Map<string, { at: number; result: RssResolveResult }>()
const serverFeedInFlight = new Map<string, Promise<RssResolveResult>>()

async function fetchFeedFollowingRedirects(
  startUrl: URL,
  headers: Record<string, string>,
): Promise<Response> {
  let current = startUrl
  for (let hop = 0; hop <= 5; hop += 1) {
    if (!isSafeFeedUrl(current)) {
      throw new Error('不支持访问该订阅地址')
    }

    const response = await fetch(current, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
    })

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location) {
        throw new Error('订阅地址返回了无效的重定向')
      }
      current = new URL(location, current)
      continue
    }

    return response
  }

  throw new Error('订阅地址重定向次数过多')
}

async function readFeedTextLimited(response: Response): Promise<string> {
  const lengthHeader = Number(response.headers.get('content-length'))
  if (Number.isFinite(lengthHeader) && lengthHeader > MAX_FEED_BYTES) {
    await response.body?.cancel()
    throw new Error('RSS 文件体积过大')
  }

  const reader = response.body?.getReader()
  if (!reader) {
    return ''
  }

  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    received += value.byteLength
    if (received > MAX_FEED_BYTES) {
      await reader.cancel()
      throw new Error('RSS 文件体积过大')
    }
    chunks.push(value)
  }

  const merged = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }

  return new TextDecoder('utf-8').decode(merged)
}

async function tryFetchRssUrl(
  targetUrl: URL,
  canonicalXmlUrl: string,
  channel: RssSourceChannel,
): Promise<RssResolveResult> {
  const profiles = buildHeaderProfiles(targetUrl)
  let lastError = '订阅源无法访问'

  for (const headers of profiles) {
    try {
      const response = await fetchFeedFollowingRedirects(targetUrl, headers)
      if (!response.ok) {
        await response.body?.cancel()
        lastError = `HTTP ${response.status}`
        if (RETRYABLE_STATUSES.has(response.status)) {
          continue
        }
        return { ok: false, error: `订阅源请求失败（${lastError}）` }
      }

      const xml = await readFeedTextLimited(response)
      const parsed = parseRssXml(xml, canonicalXmlUrl)
      if (!parsed) {
        lastError = '未能解析 RSS 内容'
        continue
      }

      return {
        ok: true,
        data: {
          ...parsed,
          resolvedVia: channel,
          resolvedFeedUrl:
            targetUrl.toString() !== canonicalXmlUrl
              ? targetUrl.toString()
              : undefined,
        },
      }
    } catch (error) {
      lastError =
        error instanceof Error ? error.message : '无法读取该订阅源'
    }
  }

  return { ok: false, error: `订阅源请求失败（${lastError}）` }
}

async function tryDirectRssCandidates(
  canonicalXmlUrl: string,
  resolvedFeedUrl?: string,
): Promise<RssResolveResult> {
  const candidates: Array<{ url: string; channel: RssSourceChannel }> = []
  const seen = new Set<string>()

  const pushCandidate = (raw: string | undefined, channel: RssSourceChannel) => {
    if (!raw) return
    try {
      const parsed = new URL(raw)
      if (!isSafeFeedUrl(parsed)) return
      const str = parsed.toString()
      if (!seen.has(str)) {
        seen.add(str)
        candidates.push({ url: str, channel })
      }
    } catch {
      // Ignore invalid URL.
    }
  }

  if (resolvedFeedUrl && resolvedFeedUrl !== canonicalXmlUrl) {
    pushCandidate(resolvedFeedUrl, 'rss-alt')
  }
  pushCandidate(canonicalXmlUrl, 'rss')
  if (canonicalXmlUrl.startsWith('http://')) {
    pushCandidate(`https://${canonicalXmlUrl.slice(7)}`, 'rss-alt')
  }

  let firstError = '无法连接订阅源'
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]
    const result = await tryFetchRssUrl(
      new URL(candidate.url),
      canonicalXmlUrl,
      candidate.channel,
    )
    if (result.ok) {
      return result
    }
    if (i === 0) {
      firstError = result.error
    }
  }

  return { ok: false, error: firstError }
}

async function resolveViaXiaoyuzhouPid(
  pid: string,
  originalXmlUrl: string,
): Promise<RssPodcast | null> {
  if (!/^[0-9a-zA-Z]{24}$/.test(pid)) {
    return null
  }
  const result = await resolveXiaoyuzhou({
    data: `https://www.xiaoyuzhoufm.com/podcast/${pid}`,
  })
  if (!result.ok || result.data.kind !== 'podcast') {
    return null
  }

  const { podcast, episodes } = result.data
  return {
    xmlUrl: originalXmlUrl,
    title: podcast.title,
    author: podcast.author,
    description: podcast.description,
    imageUrl: podcast.thumbnailUrl || podcast.imageUrl,
    link: `https://www.xiaoyuzhoufm.com/podcast/${podcast.pid}`,
    xiaoyuzhouPid: podcast.pid,
    totalEpisodes: podcast.episodeCount || episodes.length,
    resolvedVia: 'xiaoyuzhou',
    episodes: episodes.map((ep) => ({
      id: ep.eid,
      title: ep.title,
      description: ep.description
        ? htmlToText(ep.description)
        : htmlToText(ep.shownotes),
      shownotes: ep.shownotes,
      pubDate: ep.pubDate,
      duration: ep.duration,
      audioUrl: ep.audioUrl,
      audioExt: ep.audioExt,
      audioSize: ep.audioSize,
      audioType: ep.audioMime,
      imageUrl:
        ep.thumbnailUrl || ep.imageUrl || podcast.thumbnailUrl || podcast.imageUrl,
      link: `https://www.xiaoyuzhoufm.com/episode/${ep.eid}`,
      xiaoyuzhouEid: ep.eid,
    })),
  }
}

async function resolveViaEarsOnMe(
  title: string,
  originalXmlUrl: string,
): Promise<{ full: RssPodcast | null; metadata: RssPodcast | null }> {
  const cleanTitle = title.trim()
  if (!cleanTitle) {
    return { full: null, metadata: null }
  }

  const mainPart = mainTitlePart(normalizeTitleForMatch(cleanTitle))
  const queries =
    mainPart.length >= 2 && mainPart !== cleanTitle.toLowerCase()
      ? [cleanTitle, mainPart]
      : [cleanTitle]

  let metadataFallback: RssPodcast | null = null

  for (const query of queries) {
    try {
      const cards = await searchEarsOnMePodcasts(query)
      const matched = cards.find((card) =>
        isMatchingPodcastTitle(card.title, cleanTitle),
      )
      if (!matched) {
        continue
      }

      const detail = await fetchEarsOnMePodcastDetail(matched.uuid)
      if (!detail) {
        continue
      }

      if (detail.xiaoyuzhouPid) {
        const viaXyz = await resolveViaXiaoyuzhouPid(
          detail.xiaoyuzhouPid,
          originalXmlUrl,
        )
        if (viaXyz) {
          return {
            full: {
              ...viaXyz,
              resolvedVia: 'earsonme',
            },
            metadata: null,
          }
        }
      }

      if (!metadataFallback) {
        metadataFallback = {
          xmlUrl: originalXmlUrl,
          title: detail.title || matched.title,
          author: detail.author,
          description: detail.description,
          imageUrl: detail.image || matched.image,
          link: detail.url,
          xiaoyuzhouPid: detail.xiaoyuzhouPid,
          episodes: [],
          totalEpisodes: detail.numberOfEpisodes,
          resolvedVia: 'earsonme',
        }
      }
    } catch {
      // Try next query or fallback channel.
    }
  }

  return { full: null, metadata: metadataFallback }
}

async function resolveViaXyzrank(
  title: string,
  originalXmlUrl: string,
): Promise<RssPodcast | null> {
  const cleanTitle = title.trim()
  if (!cleanTitle) {
    return null
  }

  const mainPart = mainTitlePart(normalizeTitleForMatch(cleanTitle))
  const queries =
    mainPart.length >= 2 && mainPart !== cleanTitle.toLowerCase()
      ? [cleanTitle, mainPart]
      : [cleanTitle]

  for (const query of queries) {
    try {
      const searchRes = await searchEpisodes({ data: query })
      if (!searchRes.ok || searchRes.items.length === 0) {
        continue
      }
      const match = searchRes.items.find((ep) =>
        isMatchingPodcastTitle(ep.podcast, cleanTitle),
      )
      if (!match) {
        continue
      }
      const epRes = await resolveXiaoyuzhou({ data: match.url })
      if (!epRes.ok || epRes.data.kind !== 'episode') {
        continue
      }
      const pid = epRes.data.episode.podcast.pid
      if (!pid) {
        continue
      }
      const pod = await resolveViaXiaoyuzhouPid(pid, originalXmlUrl)
      if (pod) {
        return pod
      }
    } catch {
      // Try next query or fallback channel.
    }
  }

  return null
}

interface ItunesResult {
  collectionName?: unknown
  artistName?: unknown
  feedUrl?: unknown
  artworkUrl600?: unknown
  artworkUrl100?: unknown
}

async function resolveViaItunes(
  title: string,
  originalXmlUrl: string,
): Promise<RssPodcast | null> {
  const cleanTitle = title.trim()
  if (!cleanTitle) {
    return null
  }

  const mainPart = mainTitlePart(normalizeTitleForMatch(cleanTitle))
  const attempts: Array<{ term: string; country: string }> = [
    { term: cleanTitle, country: 'CN' },
    ...(mainPart.length >= 2 && mainPart !== cleanTitle.toLowerCase()
      ? [{ term: mainPart, country: 'CN' }]
      : []),
    { term: cleanTitle, country: 'US' },
  ]

  for (const { term, country } of attempts) {
    try {
      const url = new URL('https://itunes.apple.com/search')
      url.searchParams.set('media', 'podcast')
      url.searchParams.set('entity', 'podcast')
      url.searchParams.set('country', country)
      url.searchParams.set('limit', '8')
      url.searchParams.set('term', term)

      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok) {
        continue
      }

      const payload = (await response.json()) as { results?: ItunesResult[] }
      const results = payload.results ?? []
      const match = results.find(
        (item) =>
          typeof item.collectionName === 'string' &&
          typeof item.feedUrl === 'string' &&
          isMatchingPodcastTitle(item.collectionName, cleanTitle),
      )

      if (!match || typeof match.feedUrl !== 'string') {
        continue
      }

      let altUrl: URL
      try {
        altUrl = new URL(match.feedUrl)
      } catch {
        continue
      }
      if (!isSafeFeedUrl(altUrl) || altUrl.toString() === originalXmlUrl) {
        continue
      }

      const fetched = await tryFetchRssUrl(altUrl, originalXmlUrl, 'itunes')
      if (fetched.ok) {
        const art =
          typeof match.artworkUrl600 === 'string'
            ? match.artworkUrl600
            : typeof match.artworkUrl100 === 'string'
              ? match.artworkUrl100
              : ''
        const artist =
          typeof match.artistName === 'string' ? match.artistName : ''
        return {
          ...fetched.data,
          imageUrl: fetched.data.imageUrl || art,
          author: fetched.data.author || artist,
          resolvedVia: 'itunes',
          resolvedFeedUrl: altUrl.toString(),
        }
      }
    } catch {
      // Try next iTunes search attempt.
    }
  }

  return null
}

async function resolveViaXimalaya(
  originalXmlUrl: string,
): Promise<RssPodcast | null> {
  const match = /ximalaya\.com\/album\/(\d+)/i.exec(originalXmlUrl)
  if (!match) {
    return null
  }
  const albumId = match[1]
  const referer = `https://www.ximalaya.com/album/${albumId}/`
  const headers = {
    'user-agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: 'application/json, text/plain, */*',
    referer,
  }

  try {
    const [albumRes, tracksRes] = await Promise.all([
      fetch(
        `https://www.ximalaya.com/revision/album/v1/simple?albumId=${albumId}`,
        { headers, signal: AbortSignal.timeout(8_000) },
      ),
      fetch(
        `https://www.ximalaya.com/revision/album/v1/getTracksList?albumId=${albumId}&pageNum=1&sort=1&pageSize=30`,
        { headers, signal: AbortSignal.timeout(8_000) },
      ),
    ])

    if (!albumRes.ok || !tracksRes.ok) {
      return null
    }

    const albumJson = (await albumRes.json()) as {
      ret?: number
      data?: {
        albumPageMainInfo?: {
          albumTitle?: string
          cover?: string
          shortIntro?: string
          richIntro?: string
        }
        anchorInfo?: { anchorName?: string }
      }
    }
    const tracksJson = (await tracksRes.json()) as {
      ret?: number
      data?: {
        trackTotalCount?: number
        tracks?: Array<{
          trackId?: number
          title?: string
          duration?: number
          createDateFormat?: string
          url?: string
        }>
      }
    }

    const info = albumJson.data?.albumPageMainInfo
    const tracks = tracksJson.data?.tracks ?? []
    if (!info?.albumTitle && tracks.length === 0) {
      return null
    }

    const rawCover = info?.cover ?? ''
    const cover = rawCover.startsWith('//')
      ? `https:${rawCover}`
      : safeHttpUrl(rawCover)

    // Optionally enrich playable audio URLs via Ximalaya's mobile track endpoint.
    const audioById = new Map<number, string>()
    try {
      const mobileRes = await fetch(
        `https://mobile.ximalaya.com/mobile/v1/album/track/ts-${Date.now()}?albumId=${albumId}&device=iPhone&isAsc=false&pageId=1&pageSize=30`,
        { headers, signal: AbortSignal.timeout(6_000) },
      )
      if (mobileRes.ok) {
        const mobileJson = (await mobileRes.json()) as {
          data?: {
            list?: Array<{
              trackId?: number
              playUrl64?: string
              playUrl32?: string
              playPathAacv224?: string
            }>
          }
        }
        for (const item of mobileJson.data?.list ?? []) {
          const audio =
            item.playPathAacv224 || item.playUrl64 || item.playUrl32 || ''
          if (item.trackId && audio) {
            audioById.set(item.trackId, safeHttpUrl(audio))
          }
        }
      }
    } catch {
      // Metadata-only is still useful when mobile endpoint is unavailable.
    }

    return {
      xmlUrl: originalXmlUrl,
      title: info?.albumTitle || '喜马拉雅专辑',
      author: albumJson.data?.anchorInfo?.anchorName || '',
      description: stripTagsToText(info?.shortIntro || info?.richIntro || ''),
      imageUrl: cover,
      link: referer,
      totalEpisodes: tracksJson.data?.trackTotalCount || tracks.length,
      resolvedVia: 'ximalaya',
      episodes: tracks.map((t, index) => {
        const tid = t.trackId ?? index
        const audioUrl = audioById.get(tid) ?? ''
        const link = t.url
          ? `https://www.ximalaya.com${t.url}`
          : `https://www.ximalaya.com/sound/${tid}`
        return {
          id: `xmly-${tid}`,
          title: t.title || '未命名声音',
          description: '',
          shownotes: '',
          pubDate: t.createDateFormat ? normalizePubDate(t.createDateFormat) : '',
          duration: typeof t.duration === 'number' ? t.duration : 0,
          audioUrl,
          audioExt: audioUrl ? audioExtFrom(audioUrl, 'audio/mp4') : 'm4a',
          audioSize: 0,
          audioType: 'audio/mp4',
          imageUrl: cover,
          link,
        }
      }),
    }
  } catch {
    return null
  }
}

async function fetchAndParseFeed(
  input: RssResolveInput,
): Promise<RssResolveResult> {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(input.url)
  } catch {
    return { ok: false, error: 'RSS 地址格式无效' }
  }

  if (!isSafeFeedUrl(parsedUrl)) {
    return { ok: false, error: '该 RSS 地址不允许被访问' }
  }

  const key = parsedUrl.toString()
  const cacheKey = `${key}|${input.resolvedFeedUrl ?? ''}|${input.xiaoyuzhouPid ?? ''}`

  if (!input.force) {
    const cached = serverFeedCache.get(cacheKey)
    if (cached && Date.now() - cached.at < SERVER_CACHE_TTL) {
      serverFeedCache.delete(cacheKey)
      serverFeedCache.set(cacheKey, cached)
      return cached.result
    }
    const pending = serverFeedInFlight.get(cacheKey)
    if (pending) {
      return pending
    }
  }

  const task = (async (): Promise<RssResolveResult> => {
    // Channel 1: direct RSS fetch across multiple podcast-client User-Agents.
    const direct = await tryDirectRssCandidates(key, input.resolvedFeedUrl)
    if (direct.ok) {
      rememberServerFeed(cacheKey, direct)
      return direct
    }

    // Channel 2: known Xiaoyuzhou podcast ID.
    if (input.xiaoyuzhouPid) {
      const byPid = await resolveViaXiaoyuzhouPid(input.xiaoyuzhouPid, key)
      if (byPid) {
        const res: RssResolveResult = { ok: true, data: byPid }
        rememberServerFeed(cacheKey, res)
        return res
      }
    }

    // Channel 3: EarsOnMe discover search -> Xiaoyuzhou podcast ID.
    let earsMetadataFallback: RssPodcast | null = null
    if (input.title) {
      const byEars = await resolveViaEarsOnMe(input.title, key)
      if (byEars.full) {
        const res: RssResolveResult = { ok: true, data: byEars.full }
        rememberServerFeed(cacheKey, res)
        return res
      }
      earsMetadataFallback = byEars.metadata

      // Channel 4: Xiaoyuzhou public podcast lookup via 中文播客榜.
      const byXyz = await resolveViaXyzrank(input.title, key)
      if (byXyz) {
        const res: RssResolveResult = { ok: true, data: byXyz }
        rememberServerFeed(cacheKey, res)
        return res
      }

      // Channel 5: Apple Podcasts / iTunes directory lookup for alternate RSS.
      const byItunes = await resolveViaItunes(input.title, key)
      if (byItunes) {
        const res: RssResolveResult = { ok: true, data: byItunes }
        rememberServerFeed(cacheKey, res)
        return res
      }
    }

    // Channel 6: Ximalaya public album API for ximalaya.com/album/<id> feeds.
    if (/ximalaya\.com\/album\/\d+/i.test(key)) {
      const byXmly = await resolveViaXimalaya(key)
      if (byXmly) {
        const res: RssResolveResult = { ok: true, data: byXmly }
        rememberServerFeed(cacheKey, res)
        return res
      }
    }

    // If all playable episode channels failed, still return EarsOnMe metadata
    // (cover, author, description, xiaoyuzhouPid) when available.
    if (earsMetadataFallback) {
      const res: RssResolveResult = { ok: true, data: earsMetadataFallback }
      rememberServerFeed(cacheKey, res)
      return res
    }

    return direct
  })().finally(() => {
    serverFeedInFlight.delete(cacheKey)
  })

  serverFeedInFlight.set(cacheKey, task)
  return task
}

function rememberServerFeed(cacheKey: string, result: RssResolveResult): void {
  if (serverFeedCache.size >= SERVER_CACHE_LIMIT) {
    const oldest = serverFeedCache.keys().next().value
    if (oldest !== undefined) {
      serverFeedCache.delete(oldest)
    }
  }
  serverFeedCache.set(cacheKey, { at: Date.now(), result })
}

export const resolveRssFeed = createServerFn({ method: 'GET' })
  .validator((input: unknown): RssResolveInput => {
    if (typeof input === 'string' && input.trim()) {
      return { url: input.trim(), force: false }
    }
    if (input && typeof input === 'object') {
      const r = input as Record<string, unknown>
      if (typeof r.url === 'string' && r.url.trim()) {
        return {
          url: r.url.trim(),
          title: typeof r.title === 'string' ? r.title.trim() : undefined,
          xiaoyuzhouPid:
            typeof r.xiaoyuzhouPid === 'string'
              ? r.xiaoyuzhouPid.trim()
              : undefined,
          resolvedFeedUrl:
            typeof r.resolvedFeedUrl === 'string'
              ? r.resolvedFeedUrl.trim()
              : undefined,
          force: r.force === true,
        }
      }
    }
    throw new Error('请提供有效的 RSS 地址')
  })
  .handler(async ({ data }): Promise<RssResolveResult> => {
    return fetchAndParseFeed(data)
  })

function normalizeInput(input: string | RssResolveInput): RssResolveInput {
  return typeof input === 'string' ? { url: input } : input
}

async function tryBrowserDirectFetch(
  input: RssResolveInput,
): Promise<RssResolveResult | null> {
  if (typeof window === 'undefined') {
    return null
  }
  const candidates = Array.from(
    new Set(
      [
        input.resolvedFeedUrl,
        input.url,
        input.url.startsWith('http://')
          ? `https://${input.url.slice(7)}`
          : undefined,
      ].filter((u): u is string => Boolean(u)),
    ),
  )

  for (const candidate of candidates) {
    try {
      const response = await fetch(candidate, {
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) {
        continue
      }
      const xml = await response.text()
      const parsed = parseRssXml(xml, input.url)
      if (parsed) {
        return {
          ok: true,
          data: {
            ...parsed,
            resolvedVia: 'browser',
            resolvedFeedUrl:
              candidate !== input.url ? candidate : undefined,
          },
        }
      }
    } catch {
      // CORS or network block from browser; ignore and return server error.
    }
  }
  return null
}

const CLIENT_FEED_TTL = 10 * 60 * 1000
const CLIENT_FEED_LIMIT = 60
const clientFeedCache = new Map<string, { at: number; result: RssResolveResult }>()
const clientFeedInFlight = new Map<string, Promise<RssResolveResult>>()

export function getCachedRssFeed(xmlUrl: string): RssResolveResult | null {
  if (typeof window === 'undefined') {
    return null
  }
  const hit = clientFeedCache.get(xmlUrl)
  if (!hit) {
    return null
  }
  if (Date.now() - hit.at >= CLIENT_FEED_TTL) {
    clientFeedCache.delete(xmlUrl)
    return null
  }
  clientFeedCache.delete(xmlUrl)
  clientFeedCache.set(xmlUrl, hit)
  return hit.result
}

export async function resolveRssFeedCached(
  rawInput: string | RssResolveInput,
  forceArg = false,
): Promise<RssResolveResult> {
  const input = normalizeInput(rawInput)
  const force = input.force === true || forceArg

  if (typeof window === 'undefined') {
    return resolveRssFeed({ data: { ...input, force } })
  }

  if (!force) {
    const cached = getCachedRssFeed(input.url)
    if (cached) {
      return cached
    }
    const pending = clientFeedInFlight.get(input.url)
    if (pending) {
      return pending
    }
  }

  const promise = resolveRssFeed({ data: { ...input, force } })
    .then(async (serverResult) => {
      if (serverResult.ok) {
        rememberClientFeed(input.url, serverResult)
        return serverResult
      }

      // Channel 6: fallback to browser-side direct fetch (uses user's own IP).
      const browserResult = await tryBrowserDirectFetch(input)
      if (browserResult?.ok) {
        rememberClientFeed(input.url, browserResult)
        return browserResult
      }

      return serverResult
    })
    .finally(() => {
      clientFeedInFlight.delete(input.url)
    })

  clientFeedInFlight.set(input.url, promise)
  return promise
}

function rememberClientFeed(xmlUrl: string, result: RssResolveResult): void {
  if (clientFeedCache.size >= CLIENT_FEED_LIMIT) {
    const oldest = clientFeedCache.keys().next().value
    if (oldest !== undefined) {
      clientFeedCache.delete(oldest)
    }
  }
  clientFeedCache.set(xmlUrl, { at: Date.now(), result })
}

export function prefetchRssFeed(input: string | RssResolveInput): void {
  if (typeof window === 'undefined') {
    return
  }
  const normalized = normalizeInput(input)
  if (!normalized.url) {
    return
  }
  void resolveRssFeedCached(normalized).catch(() => {})
}
