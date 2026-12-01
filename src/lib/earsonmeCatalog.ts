import { createServerFn } from '@tanstack/react-start'

import {
  EARSONME_GENRES,
  fetchEarsOnMeCatalog,
  fetchEarsOnMePodcastDetail,
  type EarsOnMeCatalogResult,
  type EarsOnMeGenre,
  type EarsOnMePodcastDetail,
  type EarsOnMeSort,
} from './earsonme'

function isValidSort(value: unknown): value is EarsOnMeSort {
  return (
    value === 'latest_episode_published_at' ||
    value === 'subscription_count' ||
    value === 'episode_count'
  )
}

export const getEarsOnMeCatalog = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    const obj = (input && typeof input === 'object' ? input : {}) as {
      genre?: unknown
      sort?: unknown
      page?: unknown
    }
    const genre =
      typeof obj.genre === 'string' &&
      EARSONME_GENRES.includes(obj.genre as EarsOnMeGenre)
        ? obj.genre
        : '全部'
    const sort: EarsOnMeSort = isValidSort(obj.sort)
      ? obj.sort
      : 'latest_episode_published_at'
    const rawPage = Number(obj.page)
    const page =
      Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
    return { genre, sort, page }
  })
  .handler(async ({ data }): Promise<EarsOnMeCatalogResult> => {
    return fetchEarsOnMeCatalog(data)
  })

export interface ResolvedEarsOnMePodcast {
  ok: boolean
  xiaoyuzhouUrl?: string
  detail?: EarsOnMePodcastDetail
}

export const resolveEarsOnMePodcast = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    const uuid =
      input && typeof input === 'object'
        ? (input as { uuid?: unknown }).uuid
        : undefined
    if (typeof uuid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(uuid)) {
      throw new Error('无效的播客标识')
    }
    return { uuid }
  })
  .handler(async ({ data }): Promise<ResolvedEarsOnMePodcast> => {
    const detail = await fetchEarsOnMePodcastDetail(data.uuid)
    if (!detail) {
      return { ok: false }
    }
    return {
      ok: true,
      xiaoyuzhouUrl: detail.xiaoyuzhouPid
        ? `https://www.xiaoyuzhoufm.com/podcast/${detail.xiaoyuzhouPid}`
        : undefined,
      detail,
    }
  })

const CLIENT_CACHE_TTL = 10 * 60 * 1000
const clientCatalogCache = new Map<
  string,
  { at: number; result: EarsOnMeCatalogResult }
>()
const clientCatalogInFlight = new Map<string, Promise<EarsOnMeCatalogResult>>()

function catalogKey(genre: string, sort: EarsOnMeSort, page: number): string {
  return `${genre}:${sort}:${page}`
}

export function peekEarsOnMeCatalogCache(
  genre: string,
  sort: EarsOnMeSort,
  page: number,
): EarsOnMeCatalogResult | null {
  if (typeof window === 'undefined') {
    return null
  }
  const key = catalogKey(genre, sort, page)
  const hit = clientCatalogCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at >= CLIENT_CACHE_TTL) {
    clientCatalogCache.delete(key)
    return null
  }
  clientCatalogCache.delete(key)
  clientCatalogCache.set(key, hit)
  return hit.result
}

export async function getEarsOnMeCatalogCached(options: {
  genre: string
  sort: EarsOnMeSort
  page: number
}): Promise<EarsOnMeCatalogResult> {
  if (typeof window === 'undefined') {
    return getEarsOnMeCatalog({ data: options })
  }

  const cached = peekEarsOnMeCatalogCache(
    options.genre,
    options.sort,
    options.page,
  )
  if (cached) {
    return cached
  }

  const key = catalogKey(options.genre, options.sort, options.page)
  const pending = clientCatalogInFlight.get(key)
  if (pending) {
    return pending
  }

  const promise = getEarsOnMeCatalog({ data: options })
    .then((result) => {
      if (result.ok) {
        if (clientCatalogCache.size >= 40) {
          const oldest = clientCatalogCache.keys().next().value
          if (oldest !== undefined) clientCatalogCache.delete(oldest)
        }
        clientCatalogCache.set(key, { at: Date.now(), result })
      }
      return result
    })
    .finally(() => {
      clientCatalogInFlight.delete(key)
    })

  clientCatalogInFlight.set(key, promise)
  return promise
}
