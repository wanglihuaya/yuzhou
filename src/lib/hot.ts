import { createServerFn } from '@tanstack/react-start'

import {
  XYZRANK_CHARTS,
  XYZRANK_EPISODES_API,
  XYZRANK_HEADERS,
  normalizeXyzrankEpisode,
  normalizeXyzrankPodcast,
  type EpisodeSummary,
  type PodcastSummary,
  type XyzrankChartKind,
  type XyzrankEpisode,
  type XyzrankPodcast,
} from './xyzrank'

const HOT_API = `${XYZRANK_EPISODES_API}?limit=12`
const CACHE_TTL = 30 * 60 * 1000
const CHART_CACHE_LIMIT = 80
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

export type HotEpisode = EpisodeSummary

export interface HotResult {
  ok: boolean
  items: HotEpisode[]
}

export type RankChartResult =
  | {
      ok: boolean
      kind: 'hot-episodes' | 'new-episodes'
      total: number
      offset: number
      limit: number
      hasMore: boolean
      items: EpisodeSummary[]
    }
  | {
      ok: boolean
      kind: 'hot-podcasts' | 'new-podcasts'
      total: number
      offset: number
      limit: number
      hasMore: boolean
      items: PodcastSummary[]
    }

let cache: { at: number; items: HotEpisode[] } | null = null
let inFlight: Promise<HotEpisode[]> | null = null

async function fetchHotEpisodes(): Promise<HotEpisode[]> {
  try {
    const response = await fetch(HOT_API, {
      headers: XYZRANK_HEADERS,
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) {
      throw new Error(`Hot list request failed: ${response.status}`)
    }

    const payload = (await response.json()) as { items?: XyzrankEpisode[] }
    const items = (payload.items ?? [])
      .map(normalizeXyzrankEpisode)
      .filter((item): item is HotEpisode => item !== null)

    if (items.length > 0) {
      cache = { at: Date.now(), items }
      return items
    }
  } catch (error) {
    if (cache) {
      return cache.items
    }
    throw error
  }

  return []
}

async function loadHotEpisodes(): Promise<HotEpisode[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL) {
    return cache.items
  }
  if (inFlight) {
    return inFlight
  }
  inFlight = fetchHotEpisodes().finally(() => {
    inFlight = null
  })
  return inFlight
}

/**
 * Public weekly ranking of Xiaoyuzhou episodes, sourced from 中文播客榜.
 * The endpoint needs no login and is cached in memory for 30 minutes.
 */
export const getHotEpisodes = createServerFn({ method: 'GET' }).handler(
  async (): Promise<HotResult> => {
    try {
      return { ok: true, items: await loadHotEpisodes() }
    } catch {
      return { ok: false, items: [] }
    }
  },
)

const chartCache = new Map<string, { at: number; result: RankChartResult }>()
const chartInFlight = new Map<string, Promise<RankChartResult>>()

function chartKey(
  kind: XyzrankChartKind,
  offset: number,
  limit: number,
): string {
  return `${kind}:${offset}:${limit}`
}

function readChartCache(key: string): RankChartResult | null {
  const hit = chartCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at >= CACHE_TTL) {
    chartCache.delete(key)
    return null
  }
  chartCache.delete(key)
  chartCache.set(key, hit)
  return hit.result
}

function writeChartCache(key: string, result: RankChartResult): void {
  if (chartCache.size >= CHART_CACHE_LIMIT) {
    const oldest = chartCache.keys().next().value
    if (oldest !== undefined) chartCache.delete(oldest)
  }
  chartCache.set(key, { at: Date.now(), result })
}

function emptyChart(
  kind: XyzrankChartKind,
  offset: number,
  limit: number,
): RankChartResult {
  if (kind === 'hot-episodes' || kind === 'new-episodes') {
    return {
      ok: false,
      kind,
      total: 0,
      offset,
      limit,
      hasMore: false,
      items: [],
    }
  }
  return {
    ok: false,
    kind,
    total: 0,
    offset,
    limit,
    hasMore: false,
    items: [],
  }
}

async function fetchRankChart(
  kind: XyzrankChartKind,
  offset: number,
  limit: number,
): Promise<RankChartResult> {
  const meta = XYZRANK_CHARTS[kind]
  const endpoint = new URL(meta.apiUrl)
  endpoint.searchParams.set('offset', String(offset))
  endpoint.searchParams.set('limit', String(limit))

  const response = await fetch(endpoint, {
    headers: XYZRANK_HEADERS,
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    throw new Error(`Chart request failed: ${response.status}`)
  }

  const payload = (await response.json()) as {
    items?: unknown[]
    total?: unknown
    offset?: unknown
    limit?: unknown
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : []
  const total =
    typeof payload.total === 'number' && Number.isFinite(payload.total)
      ? Math.max(0, Math.floor(payload.total))
      : rawItems.length
  const reportedOffset =
    typeof payload.offset === 'number' && Number.isFinite(payload.offset)
      ? Math.max(0, Math.floor(payload.offset))
      : offset
  const hasMore =
    rawItems.length > 0 && reportedOffset + rawItems.length < total

  if (kind === 'hot-episodes' || kind === 'new-episodes') {
    const items = (rawItems as XyzrankEpisode[])
      .map(normalizeXyzrankEpisode)
      .filter((item): item is EpisodeSummary => item !== null)
    return {
      ok: true,
      kind,
      total,
      offset: reportedOffset,
      limit,
      hasMore,
      items,
    }
  }

  const items = (rawItems as XyzrankPodcast[])
    .map(normalizeXyzrankPodcast)
    .filter((item): item is PodcastSummary => item !== null)
  return {
    ok: true,
    kind,
    total,
    offset: reportedOffset,
    limit,
    hasMore,
    items,
  }
}

function isChartKind(value: unknown): value is XyzrankChartKind {
  return (
    value === 'hot-episodes' ||
    value === 'hot-podcasts' ||
    value === 'new-episodes' ||
    value === 'new-podcasts'
  )
}

export const getRankChart = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    const obj = (input && typeof input === 'object' ? input : {}) as {
      kind?: unknown
      offset?: unknown
      limit?: unknown
    }
    const kind: XyzrankChartKind = isChartKind(obj.kind)
      ? obj.kind
      : 'hot-episodes'
    const rawOffset = Number(obj.offset)
    const offset =
      Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0
    const rawLimit = Number(obj.limit)
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(MAX_PAGE_SIZE, Math.floor(rawLimit))
        : DEFAULT_PAGE_SIZE
    return { kind, offset, limit }
  })
  .handler(async ({ data }): Promise<RankChartResult> => {
    const key = chartKey(data.kind, data.offset, data.limit)
    const cached = readChartCache(key)
    if (cached) {
      return cached
    }

    const pending = chartInFlight.get(key)
    if (pending) {
      return pending
    }

    const promise = fetchRankChart(data.kind, data.offset, data.limit)
      .then((result) => {
        if (result.ok) {
          writeChartCache(key, result)
        }
        return result
      })
      .catch(() => emptyChart(data.kind, data.offset, data.limit))
      .finally(() => {
        chartInFlight.delete(key)
      })

    chartInFlight.set(key, promise)
    return promise
  })

const CLIENT_CACHE_TTL = 10 * 60 * 1000
let clientHotCache: { at: number; result: HotResult } | null = null
let clientHotInFlight: Promise<HotResult> | null = null

export function peekHotEpisodesCache(): HotResult | null {
  if (
    typeof window !== 'undefined' &&
    clientHotCache &&
    Date.now() - clientHotCache.at < CLIENT_CACHE_TTL
  ) {
    return clientHotCache.result
  }
  return null
}

export async function getHotEpisodesCached(): Promise<HotResult> {
  if (typeof window === 'undefined') {
    return getHotEpisodes()
  }

  const cached = peekHotEpisodesCache()
  if (cached) {
    return cached
  }

  if (clientHotInFlight) {
    return clientHotInFlight
  }

  clientHotInFlight = getHotEpisodes()
    .then((result) => {
      if (result.ok && result.items.length > 0) {
        clientHotCache = { at: Date.now(), result }
      }
      return result
    })
    .finally(() => {
      clientHotInFlight = null
    })

  return clientHotInFlight
}

const clientChartCache = new Map<
  string,
  { at: number; result: RankChartResult }
>()
const clientChartInFlight = new Map<string, Promise<RankChartResult>>()

export function peekRankChartCache(
  kind: XyzrankChartKind,
  offset = 0,
  limit = DEFAULT_PAGE_SIZE,
): RankChartResult | null {
  if (typeof window === 'undefined') {
    return null
  }
  const key = chartKey(kind, offset, limit)
  const hit = clientChartCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at >= CLIENT_CACHE_TTL) {
    clientChartCache.delete(key)
    return null
  }
  clientChartCache.delete(key)
  clientChartCache.set(key, hit)
  return hit.result
}

export async function getRankChartCached(options: {
  kind: XyzrankChartKind
  offset?: number
  limit?: number
}): Promise<RankChartResult> {
  const offset = Math.max(0, options.offset ?? 0)
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, options.limit ?? DEFAULT_PAGE_SIZE))

  if (typeof window === 'undefined') {
    return getRankChart({ data: { kind: options.kind, offset, limit } })
  }

  const cached = peekRankChartCache(options.kind, offset, limit)
  if (cached) {
    return cached
  }

  const key = chartKey(options.kind, offset, limit)
  const pending = clientChartInFlight.get(key)
  if (pending) {
    return pending
  }

  const promise = getRankChart({ data: { kind: options.kind, offset, limit } })
    .then((result) => {
      if (result.ok) {
        if (clientChartCache.size >= 40) {
          const oldest = clientChartCache.keys().next().value
          if (oldest !== undefined) clientChartCache.delete(oldest)
        }
        clientChartCache.set(key, { at: Date.now(), result })
      }
      return result
    })
    .finally(() => {
      clientChartInFlight.delete(key)
    })

  clientChartInFlight.set(key, promise)
  return promise
}
