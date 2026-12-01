import { useEffect, useSyncExternalStore } from 'react'

import type { ParsedOpmlFeed } from './opml'
import type { RssSourceChannel } from './rss'

export interface SubscriptionEpisodePreview {
  id: string
  title: string
  pubDate: string
  duration: number
  audioUrl: string
  audioSize: number
  audioType: string
  imageUrl: string
  link: string
  xiaoyuzhouEid?: string
}

export interface SubscriptionItem {
  xmlUrl: string
  title: string
  description: string
  author: string
  image: string
  htmlUrl: string
  category: string
  sourceLabel: string
  isXiaoyuzhouFeed: boolean
  xiaoyuzhouPid?: string
  resolvedFeedUrl?: string
  resolvedVia?: RssSourceChannel
  syncError?: string
  importedAt: number
  syncedAt?: number
  latestEpisode?: SubscriptionEpisodePreview
  recentEpisodes?: SubscriptionEpisodePreview[]
}

const STORAGE_KEY = 'cosmos-archive:subscriptions'
const SUBSCRIPTION_LIMIT = 500
const RECENT_EPISODES_PER_FEED = 10

const EMPTY_LIST: SubscriptionItem[] = []
let currentItems: SubscriptionItem[] = EMPTY_LIST
let hydrated = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function isPreview(value: unknown): value is SubscriptionEpisodePreview {
  if (!value || typeof value !== 'object') {
    return false
  }
  const r = value as Record<string, unknown>
  return typeof r.id === 'string' && typeof r.title === 'string'
}

function isSubscriptionItem(value: unknown): value is SubscriptionItem {
  if (!value || typeof value !== 'object') {
    return false
  }
  const r = value as Record<string, unknown>
  return (
    typeof r.xmlUrl === 'string' &&
    r.xmlUrl.length > 0 &&
    typeof r.title === 'string'
  )
}

function normalizeItem(raw: SubscriptionItem): SubscriptionItem {
  const recent = Array.isArray(raw.recentEpisodes)
    ? raw.recentEpisodes.filter(isPreview).slice(0, RECENT_EPISODES_PER_FEED)
    : undefined

  return {
    xmlUrl: raw.xmlUrl,
    title: raw.title,
    description: typeof raw.description === 'string' ? raw.description : '',
    author: typeof raw.author === 'string' ? raw.author : '',
    image: typeof raw.image === 'string' ? raw.image : '',
    htmlUrl: typeof raw.htmlUrl === 'string' ? raw.htmlUrl : '',
    category: typeof raw.category === 'string' ? raw.category : '',
    sourceLabel:
      typeof raw.sourceLabel === 'string' ? raw.sourceLabel : 'RSS',
    isXiaoyuzhouFeed: raw.isXiaoyuzhouFeed === true,
    xiaoyuzhouPid:
      typeof raw.xiaoyuzhouPid === 'string' && raw.xiaoyuzhouPid
        ? raw.xiaoyuzhouPid
        : undefined,
    resolvedFeedUrl:
      typeof raw.resolvedFeedUrl === 'string' && raw.resolvedFeedUrl
        ? raw.resolvedFeedUrl
        : undefined,
    resolvedVia:
      typeof raw.resolvedVia === 'string' && raw.resolvedVia
        ? raw.resolvedVia
        : undefined,
    syncError:
      typeof raw.syncError === 'string' && raw.syncError
        ? raw.syncError
        : undefined,
    importedAt:
      typeof raw.importedAt === 'number' ? raw.importedAt : Date.now(),
    syncedAt: typeof raw.syncedAt === 'number' ? raw.syncedAt : undefined,
    latestEpisode: isPreview(raw.latestEpisode) ? raw.latestEpisode : undefined,
    recentEpisodes: recent,
  }
}

function readFromStorage(): SubscriptionItem[] {
  if (typeof window === 'undefined') {
    return EMPTY_LIST
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return EMPTY_LIST
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return EMPTY_LIST
    }
    const seen = new Set<string>()
    const list: SubscriptionItem[] = []
    for (const entry of parsed) {
      if (!isSubscriptionItem(entry) || seen.has(entry.xmlUrl)) {
        continue
      }
      seen.add(entry.xmlUrl)
      list.push(normalizeItem(entry))
      if (list.length >= SUBSCRIPTION_LIMIT) {
        break
      }
    }
    return list
  } catch {
    return EMPTY_LIST
  }
}

function ensureHydrated(): void {
  if (hydrated || typeof window === 'undefined') {
    return
  }
  hydrated = true
  currentItems = readFromStorage()
}

function persist(next: SubscriptionItem[]): void {
  const capped = next.slice(0, SUBSCRIPTION_LIMIT)
  currentItems = capped
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(capped))
    } catch {
      // If quota is tight, strip recentEpisodes caches and retry.
      const compact = capped.map(({ recentEpisodes: _r, ...rest }) => rest)
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact))
      } catch {
        // Storage disabled or full; keep in-memory state for this session.
      }
    }
  }
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): SubscriptionItem[] {
  return currentItems
}

function getServerSnapshot(): SubscriptionItem[] {
  return EMPTY_LIST
}

let storageListenerBound = false

export function useSubscriptions(): SubscriptionItem[] {
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  useEffect(() => {
    if (!hydrated) {
      hydrated = true
      const loaded = readFromStorage()
      if (loaded.length > 0) {
        currentItems = loaded
        emit()
      }
    }

    if (!storageListenerBound) {
      storageListenerBound = true
      window.addEventListener('storage', (event) => {
        if (event.key === STORAGE_KEY) {
          currentItems = readFromStorage()
          emit()
        }
      })
    }
  }, [])

  return list
}

export function importSubscriptions(
  feeds: ParsedOpmlFeed[],
  mode: 'merge' | 'replace' = 'merge',
): { added: number; updated: number; total: number } {
  ensureHydrated()
  const now = Date.now()
  const base = mode === 'replace' ? [] : currentItems
  const byUrl = new Map<string, SubscriptionItem>()

  for (const item of base) {
    byUrl.set(item.xmlUrl, item)
  }

  let added = 0
  let updated = 0

  for (const feed of feeds) {
    const existing = byUrl.get(feed.xmlUrl)
    if (existing) {
      updated += 1
      byUrl.set(feed.xmlUrl, {
        ...existing,
        title: feed.title || existing.title,
        description: existing.description || feed.description,
        htmlUrl: feed.htmlUrl || existing.htmlUrl,
        category: feed.category || existing.category,
        sourceLabel: feed.sourceLabel || existing.sourceLabel,
        isXiaoyuzhouFeed: feed.isXiaoyuzhouFeed,
      })
    } else {
      added += 1
      byUrl.set(feed.xmlUrl, {
        xmlUrl: feed.xmlUrl,
        title: feed.title,
        description: feed.description,
        author: '',
        image: '',
        htmlUrl: feed.htmlUrl,
        category: feed.category,
        sourceLabel: feed.sourceLabel,
        isXiaoyuzhouFeed: feed.isXiaoyuzhouFeed,
        importedAt: now,
      })
    }
  }

  const next = Array.from(byUrl.values()).slice(0, SUBSCRIPTION_LIMIT)
  persist(next)
  return { added, updated, total: next.length }
}

export function updateSubscriptionMeta(
  xmlUrl: string,
  patch: Partial<SubscriptionItem>,
): void {
  ensureHydrated()
  let changed = false
  const next = currentItems.map((item) => {
    if (item.xmlUrl !== xmlUrl) {
      return item
    }
    changed = true
    return normalizeItem({ ...item, ...patch })
  })
  if (changed) {
    persist(next)
  }
}

export function removeSubscription(xmlUrl: string): void {
  ensureHydrated()
  const next = currentItems.filter((item) => item.xmlUrl !== xmlUrl)
  if (next.length !== currentItems.length) {
    persist(next)
  }
}

export function restoreSubscriptions(items: SubscriptionItem[]): void {
  ensureHydrated()
  persist(items.map(normalizeItem))
}

export function clearSubscriptions(): void {
  ensureHydrated()
  persist([])
}
