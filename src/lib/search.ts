import { createServerFn } from '@tanstack/react-start'

import {
  fetchEarsOnMePodcastDetail,
  searchEarsOnMePodcasts,
} from './earsonme'
import {
  XYZRANK_EPISODES_API,
  XYZRANK_HEADERS,
  normalizeXyzrankEpisode,
  type EpisodeSummary,
  type XyzrankEpisode,
} from './xyzrank'

const SEARCH_LIMIT = 50
const REQUEST_TIMEOUT = 8000
const CACHE_TTL = 5 * 60 * 1000
const CACHE_LIMIT = 30

export type SearchEpisode = EpisodeSummary

export interface SearchResult {
  ok: boolean
  items: SearchEpisode[]
  total: number
}

interface CachedResult {
  at: number
  result: SearchResult
}

const cache = new Map<string, CachedResult>()
const inFlight = new Map<string, Promise<SearchResult>>()

function readCache(key: string): SearchResult | null {
  const hit = cache.get(key)
  if (!hit) {
    return null
  }

  if (Date.now() - hit.at >= CACHE_TTL) {
    cache.delete(key)
    return null
  }

  // Refresh insertion order so the least recently used entry is evicted first.
  cache.delete(key)
  cache.set(key, hit)
  return hit.result
}

function writeCache(key: string, result: SearchResult): void {
  cache.set(key, { at: Date.now(), result })
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) {
      cache.delete(oldest)
    }
  }
}

async function searchViaEarsOnMe(query: string): Promise<SearchResult | null> {
  try {
    const cards = await searchEarsOnMePodcasts(query)
    if (cards.length === 0) {
      return null
    }
    const details = await Promise.all(
      cards.slice(0, 5).map(async (card) => ({
        card,
        detail: await fetchEarsOnMePodcastDetail(card.uuid),
      })),
    )

    const items: SearchEpisode[] = []
    for (const { card, detail } of details) {
      if (!detail?.xiaoyuzhouPid) {
        continue
      }
      items.push({
        url: `https://www.xiaoyuzhoufm.com/podcast/${detail.xiaoyuzhouPid}`,
        title: detail.title || card.title,
        podcast: detail.author || 'EarsOnMe 播客',
        image: detail.image || card.image,
        playCount: 0,
        duration: 0,
        genre: '',
      })
    }

    if (items.length === 0) {
      return null
    }

    return { ok: true, items, total: items.length }
  } catch {
    return null
  }
}

async function fetchXyzrank(key: string, query: string): Promise<SearchResult> {
  const endpoint = new URL(XYZRANK_EPISODES_API)
  endpoint.searchParams.set('offset', '0')
  endpoint.searchParams.set('limit', String(SEARCH_LIMIT))
  endpoint.searchParams.set('q', query)

  try {
    const response = await fetch(endpoint, {
      headers: XYZRANK_HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    })
    if (!response.ok) {
      throw new Error(`Search request failed: ${response.status}`)
    }

    const payload = (await response.json()) as {
      items?: XyzrankEpisode[]
      total?: unknown
    }
    const items = (payload.items ?? [])
      .map(normalizeXyzrankEpisode)
      .filter((item): item is SearchEpisode => item !== null)
    const reportedTotal =
      typeof payload.total === 'number' && Number.isFinite(payload.total)
        ? Math.max(0, Math.floor(payload.total))
        : items.length

    if (items.length > 0) {
      const result: SearchResult = {
        ok: true,
        items,
        total: Math.max(reportedTotal, items.length),
      }
      writeCache(key, result)
      return result
    }
  } catch {
    // Fall through to EarsOnMe fallback search.
  }

  const fallback = await searchViaEarsOnMe(query)
  if (fallback) {
    writeCache(key, fallback)
    return fallback
  }

  return { ok: false, items: [], total: 0 }
}

async function searchXyzrank(query: string): Promise<SearchResult> {
  const key = query.toLocaleLowerCase('zh-CN')
  const cached = readCache(key)
  if (cached) {
    return cached
  }

  const pending = inFlight.get(key)
  if (pending) {
    return pending
  }

  const promise = fetchXyzrank(key, query).finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, promise)
  return promise
}

/**
 * Keyword search across Xiaoyuzhou episodes, backed by the public
 * 中文播客榜 API. Short-lived memory caching keeps repeated queries cheap.
 */
export const searchEpisodes = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    if (typeof input !== 'string' || !input.trim()) {
      throw new Error('请输入搜索关键词')
    }
    return Array.from(input.trim()).slice(0, 80).join('')
  })
  .handler(async ({ data }): Promise<SearchResult> => {
    return searchXyzrank(data)
  })

const CLIENT_CACHE_LIMIT = 25
const clientSearchCache = new Map<string, CachedResult>()
const clientSearchInFlight = new Map<string, Promise<SearchResult>>()

export function peekSearchCache(query: string): SearchResult | null {
  if (typeof window === 'undefined') {
    return null
  }
  const key = query.trim().toLocaleLowerCase('zh-CN')
  const hit = clientSearchCache.get(key)
  if (!hit) {
    return null
  }
  if (Date.now() - hit.at >= CACHE_TTL) {
    clientSearchCache.delete(key)
    return null
  }
  clientSearchCache.delete(key)
  clientSearchCache.set(key, hit)
  return hit.result
}

export async function searchEpisodesCached(
  query: string,
): Promise<SearchResult> {
  if (typeof window === 'undefined') {
    return searchEpisodes({ data: query })
  }

  const trimmed = query.trim()
  const key = trimmed.toLocaleLowerCase('zh-CN')
  const cached = peekSearchCache(trimmed)
  if (cached) {
    return cached
  }

  const pending = clientSearchInFlight.get(key)
  if (pending) {
    return pending
  }

  const promise = searchEpisodes({ data: trimmed })
    .then((result) => {
      if (result.ok) {
        if (clientSearchCache.size >= CLIENT_CACHE_LIMIT) {
          const oldest = clientSearchCache.keys().next().value
          if (oldest !== undefined) {
            clientSearchCache.delete(oldest)
          }
        }
        clientSearchCache.set(key, { at: Date.now(), result })
      }
      return result
    })
    .finally(() => {
      clientSearchInFlight.delete(key)
    })

  clientSearchInFlight.set(key, promise)
  return promise
}
