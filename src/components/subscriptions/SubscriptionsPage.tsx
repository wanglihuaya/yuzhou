import { useMemo, useRef, useState } from 'react'
import {
  Clock,
  Download,
  FileUp,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Rss,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { useAudioPlayer, type PlaybackTrack } from '@/components/AudioPlayer'
import { Cover } from '@/components/Cover'
import { InputGroup } from '@cloudflare/kumo/components/input-group'
import { Select } from '@cloudflare/kumo/components/select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { downloadText } from '@/lib/browser'
import { formatDate, formatDuration } from '@/lib/format'
import { generateOpml } from '@/lib/opml'
import {
  prefetchRssFeed,
  resolveRssFeedCached,
  type RssSourceChannel,
} from '@/lib/rss'
import {
  clearSubscriptions,
  removeSubscription,
  restoreSubscriptions,
  updateSubscriptionMeta,
  useSubscriptions,
  type SubscriptionEpisodePreview,
  type SubscriptionItem,
} from '@/lib/subscriptions'
import { cn } from '@/lib/utils'
import { sanitizeFilename } from '@/lib/xiaoyuzhou'

import { FeedDetailView } from './FeedDetailView'
import { OpmlImportPanel } from './OpmlImportPanel'

type SourceFilter = 'all' | 'xiaoyuzhou' | 'other' | 'failed'
type SortMode = 'recent' | 'imported' | 'title'

interface TimelineEpisode {
  podcast: SubscriptionItem
  episode: SubscriptionEpisodePreview
  pubTime: number
}

const FALLBACK_CHANNEL_BADGE: Partial<Record<RssSourceChannel, string>> = {
  earsonme: 'EarsOnMe 源',
  xiaoyuzhou: '小宇宙主页',
  itunes: 'Apple 源',
  ximalaya: '喜马拉雅接口',
  browser: '浏览器直连',
  'rss-alt': '备用源',
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return 'unknown'
  }
}

/** Round-robin interleave items by hostname to avoid bursting one CDN. */
function interleaveByHost(items: SubscriptionItem[]): SubscriptionItem[] {
  const buckets = new Map<string, SubscriptionItem[]>()
  for (const item of items) {
    const host = hostOf(item.resolvedFeedUrl || item.xmlUrl)
    const list = buckets.get(host)
    if (list) {
      list.push(item)
    } else {
      buckets.set(host, [item])
    }
  }
  const queues = Array.from(buckets.values())
  const result: SubscriptionItem[] = []
  let active = true
  while (active) {
    active = false
    for (const q of queues) {
      const next = q.shift()
      if (next) {
        result.push(next)
        active = true
      }
    }
  }
  return result
}

function previewToTrack(
  episode: SubscriptionEpisodePreview,
  podcast: SubscriptionItem,
): PlaybackTrack {
  return {
    id: episode.xiaoyuzhouEid || episode.id,
    title: episode.title,
    podcast: podcast.title,
    cover: episode.imageUrl || podcast.image,
    src: episode.audioUrl,
    duration: episode.duration,
    filename: `${sanitizeFilename(episode.title)} - ${sanitizeFilename(
      podcast.title,
    )}.${'mp3'}`,
  }
}

export function SubscriptionsPage() {
  const subscriptions = useSubscriptions()
  const player = useAudioPlayer()

  const [selectedXmlUrl, setSelectedXmlUrl] = useState<string | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [query, setQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')
  const [sortMode, setSortMode] = useState<SortMode>('recent')
  const [syncProgress, setSyncProgress] = useState<{
    done: number
    total: number
  } | null>(null)
  const syncAbortRef = useRef(false)

  const selectedSubscription = useMemo(
    () =>
      selectedXmlUrl
        ? subscriptions.find((item) => item.xmlUrl === selectedXmlUrl) ?? null
        : null,
    [subscriptions, selectedXmlUrl],
  )

  const xiaoyuzhouCount = useMemo(
    () => subscriptions.filter((item) => item.isXiaoyuzhouFeed).length,
    [subscriptions],
  )
  const syncedCount = useMemo(
    () => subscriptions.filter((item) => Boolean(item.syncedAt)).length,
    [subscriptions],
  )
  const failedCount = useMemo(
    () => subscriptions.filter((item) => Boolean(item.syncError)).length,
    [subscriptions],
  )

  const filteredSubscriptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = subscriptions.filter((item) => {
      if (sourceFilter === 'xiaoyuzhou' && !item.isXiaoyuzhouFeed) {
        return false
      }
      if (sourceFilter === 'other' && item.isXiaoyuzhouFeed) {
        return false
      }
      if (sourceFilter === 'failed' && !item.syncError) {
        return false
      }
      if (!q) {
        return true
      }
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q) ||
        item.sourceLabel.toLowerCase().includes(q)
      )
    })

    if (sortMode === 'title') {
      return [...filtered].sort((a, b) =>
        a.title.localeCompare(b.title, 'zh-CN'),
      )
    }
    if (sortMode === 'recent') {
      return [...filtered].sort((a, b) => {
        const aTime = a.latestEpisode?.pubDate
          ? Date.parse(a.latestEpisode.pubDate) || 0
          : 0
        const bTime = b.latestEpisode?.pubDate
          ? Date.parse(b.latestEpisode.pubDate) || 0
          : 0
        if (bTime !== aTime) return bTime - aTime
        return (b.syncedAt ?? 0) - (a.syncedAt ?? 0)
      })
    }
    return filtered
  }, [subscriptions, query, sourceFilter, sortMode])

  const timelineEpisodes = useMemo<TimelineEpisode[]>(() => {
    const seen = new Set<string>()
    const entries: TimelineEpisode[] = []
    for (const podcast of subscriptions) {
      const list =
        podcast.recentEpisodes ??
        (podcast.latestEpisode ? [podcast.latestEpisode] : [])
      for (const episode of list) {
        const dedupeKey = `${podcast.xmlUrl}::${episode.id}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        const pubTime = episode.pubDate ? Date.parse(episode.pubDate) || 0 : 0
        entries.push({ podcast, episode, pubTime })
      }
    }
    entries.sort((a, b) => b.pubTime - a.pubTime)
    return entries.slice(0, 100)
  }, [subscriptions])

  async function syncTargets(targets: SubscriptionItem[], force = false) {
    if (syncProgress) return
    if (targets.length === 0) {
      toast('没有需要同步的订阅')
      return
    }

    syncAbortRef.current = false
    let done = 0
    let succeeded = 0
    let fallbackUsed = 0
    let failed = 0
    const total = targets.length
    setSyncProgress({ done: 0, total })

    const queue = interleaveByHost(targets)
    const hostLocks = new Map<string, Promise<void>>()

    const runWithHostPacing = async (item: SubscriptionItem) => {
      const host = hostOf(item.resolvedFeedUrl || item.xmlUrl)
      const prev = hostLocks.get(host) ?? Promise.resolve()
      let release!: () => void
      const nextLock = new Promise<void>((resolve) => {
        release = resolve
      })
      hostLocks.set(host, nextLock)
      await prev
      try {
        if (syncAbortRef.current) return
        const result = await resolveRssFeedCached({
          url: item.xmlUrl,
          title: item.title,
          xiaoyuzhouPid: item.xiaoyuzhouPid,
          resolvedFeedUrl: item.resolvedFeedUrl,
          force,
        })
        if (result.ok) {
          succeeded += 1
          if (result.data.resolvedVia && result.data.resolvedVia !== 'rss') {
            fallbackUsed += 1
          }
          updateSubscriptionMeta(item.xmlUrl, {
            title: result.data.title || item.title,
            author: result.data.author,
            description: result.data.description || item.description,
            image: result.data.imageUrl || item.image,
            htmlUrl: result.data.link || item.htmlUrl,
            xiaoyuzhouPid: result.data.xiaoyuzhouPid || item.xiaoyuzhouPid,
            resolvedFeedUrl:
              result.data.resolvedFeedUrl || item.resolvedFeedUrl,
            resolvedVia: result.data.resolvedVia,
            syncError: undefined,
            syncedAt: Date.now(),
            latestEpisode: result.data.episodes[0]
              ? {
                  id: result.data.episodes[0].id,
                  title: result.data.episodes[0].title,
                  pubDate: result.data.episodes[0].pubDate,
                  duration: result.data.episodes[0].duration,
                  audioUrl: result.data.episodes[0].audioUrl,
                  audioSize: result.data.episodes[0].audioSize,
                  audioType: result.data.episodes[0].audioType,
                  imageUrl: result.data.episodes[0].imageUrl,
                  link: result.data.episodes[0].link,
                  xiaoyuzhouEid: result.data.episodes[0].xiaoyuzhouEid,
                }
              : undefined,
            recentEpisodes: result.data.episodes.slice(0, 10).map((ep) => ({
              id: ep.id,
              title: ep.title,
              pubDate: ep.pubDate,
              duration: ep.duration,
              audioUrl: ep.audioUrl,
              audioSize: ep.audioSize,
              audioType: ep.audioType,
              imageUrl: ep.imageUrl,
              link: ep.link,
              xiaoyuzhouEid: ep.xiaoyuzhouEid,
            })),
          })
        } else {
          failed += 1
          updateSubscriptionMeta(item.xmlUrl, {
            syncError: result.error,
          })
        }
        // Small per-host cooldown so CDNs don't rate-limit sequential hits.
        await new Promise((r) => window.setTimeout(r, 250))
      } finally {
        release()
      }
    }

    const workers = Array.from({ length: Math.min(4, total) }, async () => {
      while (queue.length > 0 && !syncAbortRef.current) {
        const item = queue.shift()
        if (!item) break
        await runWithHostPacing(item)
        done += 1
        setSyncProgress({ done, total })
      }
    })

    await Promise.all(workers)
    setSyncProgress(null)
    if (syncAbortRef.current) {
      toast('已停止同步', { description: `已完成 ${succeeded} 个订阅` })
    } else if (failed === 0) {
      toast.success(`全部同步成功（${succeeded}/${total}）`, {
        description:
          fallbackUsed > 0
            ? `其中 ${fallbackUsed} 个通过备用渠道自动获取。`
            : '封面与最新单集已更新。',
      })
    } else {
      toast(`同步完成：${succeeded}/${total} 成功，${failed} 个失败`, {
        description:
          fallbackUsed > 0
            ? `其中 ${fallbackUsed} 个通过备用渠道获取；可点击「重试失败」或进详情关联小宇宙链接。`
            : '可筛选「失败」查看原因，或在详情页关联小宇宙链接 / 备用源。',
      })
    }
  }

  function handleExportOpml() {
    if (subscriptions.length === 0) return
    const xml = generateOpml(subscriptions)
    downloadText('cosmos-subscriptions.opml', xml)
    toast.success(`已导出 ${subscriptions.length} 个订阅为 OPML`)
  }

  function handleClearAll() {
    const snapshot = subscriptions
    clearSubscriptions()
    setSelectedXmlUrl(null)
    toast('已清空全部订阅', {
      action: {
        label: '撤销',
        onClick: () => restoreSubscriptions(snapshot),
      },
    })
  }

  function handleRemoveOne(item: SubscriptionItem) {
    const snapshot = subscriptions
    removeSubscription(item.xmlUrl)
    toast(`已移除「${item.title}」`, {
      action: {
        label: '撤销',
        onClick: () => restoreSubscriptions(snapshot),
      },
    })
  }

  return (
    <main className="relative w-full pb-[max(3rem,env(safe-area-inset-bottom))]">
      <div className="paper-band" aria-hidden="true" />

      <div className="relative mx-auto w-full max-w-[980px] px-5 pt-8 sm:px-6 sm:pt-10">
        {selectedSubscription ? (
          <FeedDetailView
            subscription={selectedSubscription}
            onBack={() => {
              setSelectedXmlUrl(null)
              window.scrollTo({ top: 0, behavior: 'auto' })
            }}
          />
        ) : subscriptions.length === 0 ? (
          <div className="mx-auto max-w-[680px] animate-rise">
            <div className="text-center">
              <p className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand">
                <Rss className="size-3.5" />
                订阅管理 · OPML 导入
              </p>
              <h1 className="mt-3 font-heading text-[28px] leading-[1.3] font-bold tracking-[-0.02em] text-foreground sm:text-[36px]">
                把在小宇宙订阅的节目，一并带过来。
              </h1>
              <p className="mx-auto mt-3 max-w-[520px] text-[14px] leading-7 text-muted-foreground">
                从小宇宙 App 导出{' '}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">
                  cosmos.opml
                </code>
                ，即可在这里识别全部订阅节目，自动通过多渠道同步封面与最新单集并随时试听或下载。
              </p>
            </div>

            <div className="mt-8">
              <OpmlImportPanel existingSubscriptions={subscriptions} />
            </div>
          </div>
        ) : (
          <div className="animate-rise">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
              <div>
                <p className="text-[10px] tracking-[0.2em] text-brand uppercase">
                  Subscriptions
                </p>
                <h1 className="mt-1 font-heading text-[26px] font-bold tracking-[-0.02em] text-foreground sm:text-[32px]">
                  我的订阅
                  <span className="ml-2.5 text-[16px] font-normal text-muted-foreground tabular-nums">
                    {subscriptions.length}
                  </span>
                </h1>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  已同步 {syncedCount}/{subscriptions.length} 个订阅封面与最新节目
                  {xiaoyuzhouCount > 0
                    ? ` · 包含 ${xiaoyuzhouCount} 个小宇宙托管源`
                    : ''}
                  {failedCount > 0 ? ` · ${failedCount} 个待重试` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  onClick={() => setShowImport((v) => !v)}
                  variant={showImport ? 'secondary' : 'default'}
                  className="h-9 rounded-[4px] px-3.5 text-[13px]"
                >
                  <FileUp className="size-4" />
                  导入 OPML
                </Button>

                {syncProgress ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      syncAbortRef.current = true
                    }}
                    className="h-9 rounded-[4px] px-3.5 text-[13px]"
                  >
                    <Loader2 className="size-4 animate-spin text-brand" />
                    同步中 {syncProgress.done}/{syncProgress.total} · 停止
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void syncTargets(subscriptions, false)}
                      className="h-9 rounded-[4px] px-3.5 text-[13px]"
                    >
                      <RefreshCw className="size-4" />
                      同步更新
                    </Button>
                    {failedCount > 0 ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          void syncTargets(
                            subscriptions.filter((item) =>
                              Boolean(item.syncError),
                            ),
                            true,
                          )
                        }
                        className="h-9 rounded-[4px] px-3.5 text-[13px] text-destructive"
                      >
                        <RefreshCw className="size-4" />
                        重试失败（{failedCount}）
                      </Button>
                    ) : null}
                  </>
                )}

                <Button
                  type="button"
                  variant="outline"
                  onClick={handleExportOpml}
                  className="h-9 rounded-[4px] px-3.5 text-[13px]"
                >
                  <Download className="size-4" />
                  导出 OPML
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  onClick={handleClearAll}
                  aria-label="清空全部订阅"
                  title="清空全部订阅"
                  className="h-9 rounded-[4px] px-2.5 text-[13px] text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>

            {showImport ? (
              <div className="mt-6">
                <OpmlImportPanel
                  existingSubscriptions={subscriptions}
                  onImported={() => setShowImport(false)}
                  onCancel={() => setShowImport(false)}
                />
              </div>
            ) : null}

            <Tabs defaultValue="shows" className="mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <TabsList className="h-9 rounded-[5px]">
                  <TabsTrigger value="shows" className="px-3 text-[13px]">
                    全部播客 ({subscriptions.length})
                  </TabsTrigger>
                  <TabsTrigger value="episodes" className="px-3 text-[13px]">
                    最新单集
                    {timelineEpisodes.length > 0
                      ? ` (${timelineEpisodes.length})`
                      : ''}
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="shows" className="mt-5 outline-none">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <InputGroup
                    size="base"
                    className="min-w-[220px] flex-1 sm:max-w-[320px]"
                  >
                    <InputGroup.Addon align="start">
                      <Search className="size-4" aria-hidden="true" />
                    </InputGroup.Addon>
                    <InputGroup.Input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="搜索播客、主播、简介或来源…"
                      aria-label="筛选订阅播客"
                    />
                    {query ? (
                      <InputGroup.Addon align="end">
                        <InputGroup.Button
                          variant="ghost"
                          onClick={() => setQuery('')}
                          aria-label="清空筛选"
                        >
                          <X className="size-3.5" />
                        </InputGroup.Button>
                      </InputGroup.Addon>
                    ) : null}
                  </InputGroup>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center rounded-[4px] border border-border bg-card p-0.5 text-[12px]">
                      {(
                        [
                          ['all', `全部 ${subscriptions.length}`],
                          ['xiaoyuzhou', `小宇宙源 ${xiaoyuzhouCount}`],
                          [
                            'other',
                            `其他源 ${subscriptions.length - xiaoyuzhouCount}`,
                          ],
                          ...(failedCount > 0
                            ? ([['failed', `失败 ${failedCount}`]] as const)
                            : []),
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSourceFilter(key)}
                          className={cn(
                            'rounded-[3px] px-2.5 py-1 transition-colors',
                            sourceFilter === key
                              ? key === 'failed'
                                ? 'bg-destructive/10 font-medium text-destructive'
                                : 'bg-brand-muted font-medium text-brand'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <Select
                      size="sm"
                      aria-label="排序方式"
                      value={sortMode}
                      onValueChange={(value) => {
                        if (value) {
                          setSortMode(value as SortMode)
                        }
                      }}
                      items={{
                        recent: '按最近更新',
                        imported: '按导入顺序',
                        title: '按名称排序',
                      }}
                      className="min-w-28"
                    />
                  </div>
                </div>

                {filteredSubscriptions.length > 0 ? (
                  <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {filteredSubscriptions.map((item) => (
                      <SubscriptionCard
                        key={item.xmlUrl}
                        item={item}
                        onOpen={() => {
                          setSelectedXmlUrl(item.xmlUrl)
                          window.scrollTo({ top: 0, behavior: 'auto' })
                        }}
                        onRemove={() => handleRemoveOne(item)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="mt-10 rounded-[6px] border border-dashed border-border py-12 text-center">
                    <p className="text-[13.5px] font-medium text-foreground">
                      没有找到匹配的播客
                    </p>
                    <p className="mt-1 text-[12px] text-muted-foreground">
                      试试清空搜索条件或切换来源筛选。
                    </p>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="episodes" className="mt-5 outline-none">
                {timelineEpisodes.length === 0 ? (
                  <div className="rounded-[6px] border border-dashed border-border px-5 py-12 text-center">
                    <p className="text-[14px] font-medium text-foreground">
                      还没有同步订阅源的最新单集
                    </p>
                    <p className="mx-auto mt-1 max-w-[400px] text-[12.5px] leading-6 text-muted-foreground">
                      OPML 文件只包含播客列表与 RSS 地址；点击下方同步即可拉取各节目的封面和最新单集。
                    </p>
                    <Button
                      type="button"
                      disabled={syncProgress !== null}
                      onClick={() =>
                        void syncTargets(
                          subscriptions.filter((item) => !item.syncedAt),
                          false,
                        )
                      }
                      className="mt-4 h-9 rounded-[4px] px-4 text-[13px]"
                    >
                      <RefreshCw
                        className={cn(
                          'size-4',
                          syncProgress && 'animate-spin',
                        )}
                      />
                      立即同步最新节目
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y divide-border rounded-[6px] border border-border bg-card px-4 sm:px-5">
                    {timelineEpisodes.map(({ podcast, episode }) => {
                      const track = previewToTrack(episode, podcast)
                      const current = player.isCurrent(track.id)
                      const isPlaying = current && player.playing

                      return (
                        <div
                          key={`${podcast.xmlUrl}::${episode.id}`}
                          className="flex items-center gap-3.5 py-4"
                        >
                          <Cover
                            src={episode.imageUrl || podcast.image}
                            alt=""
                            className="size-12 shrink-0 rounded-[4px]"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-1 text-[14px] font-medium text-foreground">
                              {episode.title}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-muted-foreground">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedXmlUrl(podcast.xmlUrl)
                                  window.scrollTo({ top: 0, behavior: 'auto' })
                                }}
                                className="font-medium text-brand hover:underline"
                              >
                                {podcast.title}
                              </button>
                              {episode.pubDate ? (
                                <span>{formatDate(episode.pubDate)}</span>
                              ) : null}
                              {episode.duration > 0 ? (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="size-3" />
                                  {formatDuration(episode.duration)}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          {episode.audioUrl ? (
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  current
                                    ? player.toggle()
                                    : player.play(track)
                                }
                                aria-label={
                                  isPlaying
                                    ? `暂停 ${episode.title}`
                                    : `播放 ${episode.title}`
                                }
                                title={isPlaying ? '暂停' : '播放'}
                                className={cn(
                                  'grid size-9 place-items-center rounded-full border transition-colors',
                                  current
                                    ? 'border-brand bg-brand text-brand-foreground'
                                    : 'border-brand/35 text-brand hover:border-brand hover:bg-brand hover:text-brand-foreground',
                                )}
                              >
                                {current && player.loading ? (
                                  <Loader2 className="size-4 animate-spin" />
                                ) : isPlaying ? (
                                  <Pause className="size-4 fill-current" />
                                ) : (
                                  <Play className="size-4 fill-current" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const added = player.enqueue(track)
                                  toast(
                                    added > 0
                                      ? '已加入待播列表'
                                      : '已在待播列表中',
                                    { description: episode.title },
                                  )
                                }}
                                aria-label={`加入待播：${episode.title}`}
                                title="加入待播列表"
                                className="hidden size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:grid"
                              >
                                <ListPlus className="size-4" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </div>
    </main>
  )
}

function SubscriptionCard({
  item,
  onOpen,
  onRemove,
}: {
  item: SubscriptionItem
  onOpen: () => void
  onRemove: () => void
}) {
  const player = useAudioPlayer()
  const latest = item.latestEpisode
  const latestTrack = latest?.audioUrl ? previewToTrack(latest, item) : null
  const current = latestTrack ? player.isCurrent(latestTrack.id) : false
  const isPlaying = current && player.playing
  const fallbackBadge = item.resolvedVia
    ? FALLBACK_CHANNEL_BADGE[item.resolvedVia]
    : undefined

  const prefetch = () =>
    prefetchRssFeed({
      url: item.xmlUrl,
      title: item.title,
      xiaoyuzhouPid: item.xiaoyuzhouPid,
      resolvedFeedUrl: item.resolvedFeedUrl,
    })

  return (
    <div className="group relative flex flex-col justify-between rounded-[6px] border border-border bg-card p-3.5 transition-colors hover:border-input hover:bg-muted/20">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onPointerDown={prefetch}
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-start gap-3 text-left focus-visible:outline-none"
        >
          {item.image ? (
            <Cover
              src={item.image}
              alt=""
              className="size-14 shrink-0 rounded-[5px]"
            />
          ) : (
            <span className="grid size-14 shrink-0 place-items-center rounded-[5px] bg-brand-muted font-heading text-[18px] font-bold text-brand">
              {Array.from(item.title.trim())[0] ?? 'P'}
            </span>
          )}

          <span className="min-w-0 flex-1 pr-6">
            <span className="line-clamp-1 block text-[14.5px] font-semibold text-foreground transition-colors group-hover:text-brand">
              {item.title}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <Badge
                variant={item.isXiaoyuzhouFeed ? 'secondary' : 'outline'}
                className={cn(
                  'h-[18px] px-1.5 text-[10px] font-normal',
                  item.isXiaoyuzhouFeed && 'bg-brand-muted text-brand',
                )}
              >
                {item.sourceLabel}
              </Badge>
              {fallbackBadge ? (
                <Badge
                  variant="outline"
                  className="h-[18px] px-1.5 text-[10px] font-normal text-brand"
                >
                  {fallbackBadge}
                </Badge>
              ) : null}
              {item.author ? (
                <span className="max-w-36 truncate">{item.author}</span>
              ) : null}
              {latest?.pubDate ? (
                <span>{formatDate(latest.pubDate)}</span>
              ) : null}
            </span>
            {item.description ? (
              <span className="mt-1.5 line-clamp-2 block text-[12px] leading-5 text-muted-foreground">
                {item.description}
              </span>
            ) : null}
          </span>
        </button>

        <button
          type="button"
          onClick={onRemove}
          aria-label={`移除订阅 ${item.title}`}
          title="移除订阅"
          className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-[4px] text-muted-foreground/60 opacity-100 transition-colors hover:bg-muted hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {latest ? (
        <div className="mt-3 flex items-center gap-2 border-t border-border/80 pt-2.5">
          <button
            type="button"
            onPointerDown={prefetch}
            onClick={onOpen}
            className="min-w-0 flex-1 truncate text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
          >
            最新：{latest.title}
          </button>
          {latestTrack ? (
            <button
              type="button"
              onClick={() =>
                current ? player.toggle() : player.play(latestTrack)
              }
              aria-label={
                isPlaying ? `暂停 ${latest.title}` : `播放 ${latest.title}`
              }
              title={isPlaying ? '暂停最新一集' : '播放最新一集'}
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-full border transition-colors',
                current
                  ? 'border-brand bg-brand text-brand-foreground'
                  : 'border-brand/35 text-brand hover:border-brand hover:bg-brand hover:text-brand-foreground',
              )}
            >
              {isPlaying ? (
                <Pause className="size-3 fill-current" />
              ) : (
                <Play className="ml-0.5 size-3 fill-current" />
              )}
            </button>
          ) : null}
        </div>
      ) : item.syncError ? (
        <button
          type="button"
          onClick={onOpen}
          className="mt-3 truncate border-t border-border/80 pt-2 text-left text-[11.5px] text-destructive/85 hover:underline"
        >
          {item.syncError} · 点此关联小宇宙或更换源
        </button>
      ) : null}
    </div>
  )
}
