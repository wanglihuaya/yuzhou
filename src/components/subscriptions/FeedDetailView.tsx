import { memo, useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Link2,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'

import { useAudioPlayer, type PlaybackTrack } from '@/components/AudioPlayer'
import { Cover } from '@/components/Cover'
import { InputGroup } from '@cloudflare/kumo/components/input-group'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { copyText, downloadFromCdn } from '@/lib/browser'
import {
  formatBytes,
  formatClock,
  formatDate,
  formatDuration,
} from '@/lib/format'
import { normalizeFeedUrl } from '@/lib/opml'
import {
  getPlaybackProgress,
  type PlaybackProgress,
} from '@/lib/playback-progress'
import {
  getCachedRssFeed,
  resolveRssFeedCached,
  type RssEpisode,
  type RssPodcast,
  type RssSourceChannel,
} from '@/lib/rss'
import {
  updateSubscriptionMeta,
  type SubscriptionEpisodePreview,
  type SubscriptionItem,
} from '@/lib/subscriptions'
import { cn } from '@/lib/utils'
import { isWeChatBrowser, signalWeChatDownloadBlocked } from '@/lib/wechat'
import {
  downloadHref,
  parseXiaoyuzhouInput,
  prefetchXiaoyuzhou,
  sanitizeFilename,
} from '@/lib/xiaoyuzhou'

const CHANNEL_LABEL: Record<RssSourceChannel, string> = {
  rss: '',
  'rss-alt': '通过备用地址获取',
  earsonme: '通过 EarsOnMe 检索并关联小宇宙获取',
  xiaoyuzhou: '通过小宇宙公开页获取',
  itunes: '通过 Apple Podcasts 源获取',
  ximalaya: '通过喜马拉雅公开接口获取',
  browser: '通过浏览器直连获取',
}

function isXiaoyuzhouCdnUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return (
      /(^|\.)xyzcdn\.net$/i.test(host) ||
      /(^|\.)xiaoyuzhoufm\.com$/i.test(host)
    )
  } catch {
    return false
  }
}

function episodeTrack(
  episode: RssEpisode,
  podcastTitle: string,
  fallbackCover: string,
): PlaybackTrack {
  const filename = `${sanitizeFilename(episode.title)} - ${sanitizeFilename(
    podcastTitle,
  )}.${episode.audioExt || 'mp3'}`
  return {
    id: episode.xiaoyuzhouEid || episode.id,
    title: episode.title,
    podcast: podcastTitle,
    cover: episode.imageUrl || fallbackCover,
    src: episode.audioUrl,
    duration: episode.duration,
    filename,
  }
}

function toPreview(episode: RssEpisode): SubscriptionEpisodePreview {
  return {
    id: episode.id,
    title: episode.title,
    pubDate: episode.pubDate,
    duration: episode.duration,
    audioUrl: episode.audioUrl,
    audioSize: episode.audioSize,
    audioType: episode.audioType,
    imageUrl: episode.imageUrl,
    link: episode.link,
    xiaoyuzhouEid: episode.xiaoyuzhouEid,
  }
}

export function FeedDetailView({
  subscription,
  onBack,
}: {
  subscription: SubscriptionItem
  onBack: () => void
}) {
  const player = useAudioPlayer()
  const [feed, setFeed] = useState<RssPodcast | null>(() => {
    const cached = getCachedRssFeed(subscription.xmlUrl)
    return cached?.ok ? cached.data : null
  })
  const [loading, setLoading] = useState(!feed)
  const [error, setError] = useState('')
  const [refreshSeq, setRefreshSeq] = useState(0)
  const [sourceEditorOpen, setSourceEditorOpen] = useState(false)
  const [sourceInput, setSourceInput] = useState(
    subscription.xiaoyuzhouPid
      ? `https://www.xiaoyuzhoufm.com/podcast/${subscription.xiaoyuzhouPid}`
      : subscription.resolvedFeedUrl || '',
  )

  useEffect(() => {
    let cancelled = false
    const force = refreshSeq > 0
    if (!force) {
      const cached = getCachedRssFeed(subscription.xmlUrl)
      if (cached?.ok) {
        setFeed(cached.data)
        setLoading(false)
        setError('')
        return
      }
    }

    setLoading(true)
    setError('')

    resolveRssFeedCached({
      url: subscription.xmlUrl,
      title: subscription.title,
      xiaoyuzhouPid: subscription.xiaoyuzhouPid,
      resolvedFeedUrl: subscription.resolvedFeedUrl,
      force,
    })
      .then((result) => {
        if (cancelled) return
        if (!result.ok) {
          setError(result.error)
          setLoading(false)
          updateSubscriptionMeta(subscription.xmlUrl, {
            syncError: result.error,
          })
          return
        }
        setFeed(result.data)
        setLoading(false)
        updateSubscriptionMeta(subscription.xmlUrl, {
          title: result.data.title || subscription.title,
          author: result.data.author,
          description: result.data.description || subscription.description,
          image: result.data.imageUrl || subscription.image,
          htmlUrl: result.data.link || subscription.htmlUrl,
          xiaoyuzhouPid:
            result.data.xiaoyuzhouPid || subscription.xiaoyuzhouPid,
          resolvedFeedUrl:
            result.data.resolvedFeedUrl || subscription.resolvedFeedUrl,
          resolvedVia: result.data.resolvedVia,
          syncError: undefined,
          syncedAt: Date.now(),
          latestEpisode: result.data.episodes[0]
            ? toPreview(result.data.episodes[0])
            : undefined,
          recentEpisodes: result.data.episodes.slice(0, 10).map(toPreview),
        })
      })
      .catch(() => {
        if (!cancelled) {
          const msg = '无法读取订阅源，请稍后重试'
          setError(msg)
          setLoading(false)
          updateSubscriptionMeta(subscription.xmlUrl, { syncError: msg })
        }
      })

    return () => {
      cancelled = true
    }
  }, [
    subscription.xmlUrl,
    subscription.xiaoyuzhouPid,
    subscription.resolvedFeedUrl,
    refreshSeq,
  ])

  const displayTitle = feed?.title || subscription.title
  const displayAuthor = feed?.author || subscription.author
  const displayDescription = feed?.description || subscription.description
  const displayImage = feed?.imageUrl || subscription.image
  const xiaoyuzhouPid = feed?.xiaoyuzhouPid || subscription.xiaoyuzhouPid
  const activeChannel = feed?.resolvedVia || subscription.resolvedVia
  const channelNotice = activeChannel ? CHANNEL_LABEL[activeChannel] : ''

  const playableTracks = useMemo(() => {
    if (!feed) return []
    return feed.episodes
      .filter((ep) => Boolean(ep.audioUrl))
      .map((ep) => episodeTrack(ep, displayTitle, displayImage))
  }, [feed, displayTitle, displayImage])

  function handleEnqueueAll() {
    if (playableTracks.length === 0) return
    const added = player.enqueue(playableTracks)
    if (added > 0) {
      toast.success(`已加入播放列表（${added} 集）`, {
        description: displayTitle,
      })
    } else {
      toast('这些单集已在播放列表中', { description: displayTitle })
    }
  }

  async function handleCopyRss() {
    const copied = await copyText(
      subscription.resolvedFeedUrl || subscription.xmlUrl,
    )
    if (copied) {
      toast.success('RSS 订阅地址已复制')
    } else {
      toast.error('复制失败')
    }
  }

  function applyCustomSource() {
    const raw = sourceInput.trim()
    if (!raw) {
      return
    }
    const xyz = parseXiaoyuzhouInput(raw)
    if (xyz && (xyz.kind === 'podcast' || xyz.kind === 'id')) {
      updateSubscriptionMeta(subscription.xmlUrl, {
        xiaoyuzhouPid: xyz.id,
        syncError: undefined,
      })
      setSourceEditorOpen(false)
      setRefreshSeq((n) => n + 1)
      toast.success('已关联小宇宙播客，正在重新拉取')
      return
    }

    const normalizedRss = normalizeFeedUrl(raw)
    if (normalizedRss) {
      updateSubscriptionMeta(subscription.xmlUrl, {
        resolvedFeedUrl: normalizedRss,
        syncError: undefined,
      })
      setSourceEditorOpen(false)
      setRefreshSeq((n) => n + 1)
      toast.success('已更新备用 RSS 地址，正在重新拉取')
      return
    }

    toast.error('请输入有效的小宇宙播客链接 / 24位ID，或 http(s) RSS 地址')
  }

  return (
    <div className="animate-rise">
      <div className="mb-6 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-[4px] px-2 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          返回订阅列表
        </button>

        <div className="flex items-center gap-2">
          {channelNotice ? (
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              {channelNotice}
            </span>
          ) : null}
          <Badge
            variant={subscription.isXiaoyuzhouFeed ? 'secondary' : 'outline'}
            className={cn(
              'h-6 px-2 text-[11px]',
              subscription.isXiaoyuzhouFeed && 'bg-brand-muted text-brand',
            )}
          >
            {subscription.sourceLabel}
          </Badge>
        </div>
      </div>

      <article className="mx-auto max-w-[680px] text-center">
        <div className="cover-frame mx-auto aspect-square w-[132px] sm:w-[152px]">
          <Cover
            src={displayImage}
            alt={`${displayTitle} 封面`}
            priority
            className="h-full w-full"
          />
        </div>

        <h2 className="mx-auto mt-4 max-w-[560px] font-heading text-[22px] leading-[1.35] font-bold tracking-[-0.01em] text-balance text-foreground sm:text-[28px]">
          {displayTitle}
        </h2>

        {displayAuthor ? (
          <p className="mt-1.5 text-[13px] text-muted-foreground">
            {displayAuthor}
          </p>
        ) : null}

        {displayDescription ? (
          <p className="mx-auto mt-3 line-clamp-3 max-w-[540px] text-[13px] leading-6 text-muted-foreground">
            {displayDescription}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button
            type="button"
            disabled={playableTracks.length === 0}
            onClick={handleEnqueueAll}
            className="h-9 rounded-[4px] px-3.5 text-[13px]"
          >
            <ListPlus className="size-4" />
            全部加入待播（{playableTracks.length}）
          </Button>

          {xiaoyuzhouPid ? (
            <Button
              asChild
              variant="outline"
              className="h-9 rounded-[4px] px-3.5 text-[13px]"
            >
              <Link
                to="/podcast/$pid"
                params={{ pid: xiaoyuzhouPid }}
                onPointerDown={() =>
                  prefetchXiaoyuzhou(
                    `https://www.xiaoyuzhoufm.com/podcast/${xiaoyuzhouPid}`,
                  )
                }
              >
                <ExternalLink className="size-4" />
                小宇宙档案页
              </Link>
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            onClick={() => void handleCopyRss()}
            className="h-9 rounded-[4px] px-3.5 text-[13px]"
          >
            <Copy className="size-4" />
            复制 RSS
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => setSourceEditorOpen((v) => !v)}
            className="h-9 rounded-[4px] px-3.5 text-[13px]"
          >
            <Link2 className="size-4" />
            更换来源
          </Button>

          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={() => setRefreshSeq((n) => n + 1)}
            className="h-9 rounded-[4px] px-3.5 text-[13px]"
          >
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
            刷新
          </Button>
        </div>

        {sourceEditorOpen ? (
          <div className="mx-auto mt-4 max-w-[520px] rounded-[6px] border border-border bg-card p-3.5 text-left">
            <p className="text-[12px] font-medium text-foreground">
              手动关联小宇宙播客或更换备用 RSS 地址
            </p>
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              原地址返回 403 时，可粘贴小宇宙播客链接（或 24 位 ID）或另一个有效的 RSS 地址。
            </p>
            <InputGroup size="base" className="mt-2.5">
              <InputGroup.Input
                value={sourceInput}
                onChange={(event) => setSourceInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    applyCustomSource()
                  }
                }}
                placeholder="https://www.xiaoyuzhoufm.com/podcast/... 或 RSS 地址"
                aria-label="自定义小宇宙或 RSS 地址"
                className="text-[12.5px]"
              />
              <InputGroup.Button
                type="button"
                variant="primary"
                onClick={applyCustomSource}
                className="px-3.5 text-[12.5px]"
              >
                应用并拉取
              </InputGroup.Button>
            </InputGroup>
          </div>
        ) : null}
      </article>

      <section className="mx-auto mt-10 max-w-[720px] border-t border-border pt-6">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-heading text-[17px] font-bold tracking-[-0.01em] text-foreground">
            最新单集
          </h3>
          {feed ? (
            <span className="text-[11px] text-muted-foreground tabular-nums">
              展示最新 {feed.episodes.length} 集
              {feed.totalEpisodes > feed.episodes.length
                ? ` · 订阅源共 ${feed.totalEpisodes} 集`
                : ''}
            </span>
          ) : null}
        </div>

        {loading && !feed ? (
          <div className="mt-4 space-y-4">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex gap-3.5 border-b border-border py-4">
                <Skeleton className="size-14 shrink-0 rounded-[4px]" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/4 rounded-[2px]" />
                  <Skeleton className="h-3 w-full rounded-[2px]" />
                  <Skeleton className="h-3 w-1/3 rounded-[2px]" />
                </div>
              </div>
            ))}
          </div>
        ) : error && !feed ? (
          <div
            role="alert"
            className="mt-6 rounded-[6px] border border-destructive/20 bg-destructive/[0.035] p-5"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold">无法读取这个订阅源</p>
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {error}（已自动尝试 EarsOnMe、小宇宙公开页、Apple Podcasts 及直连渠道）
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => setRefreshSeq((n) => n + 1)}
                    className="h-8 rounded-[4px] px-3 text-[12.5px]"
                  >
                    重试
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSourceEditorOpen(true)}
                    className="h-8 rounded-[4px] px-3 text-[12.5px]"
                  >
                    <Link2 className="size-3.5" />
                    关联小宇宙链接 / 备用源
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : feed && feed.episodes.length > 0 ? (
          <div className="mt-2 divide-y divide-border">
            {feed.episodes.map((episode) => (
              <FeedEpisodeRow
                key={episode.id}
                episode={episode}
                podcastTitle={displayTitle}
                podcastCover={displayImage}
                queue={playableTracks}
              />
            ))}
          </div>
        ) : (
          <p className="py-12 text-center text-[13px] text-muted-foreground">
            这个订阅源暂时没有可读取的单集。
          </p>
        )}
      </section>
    </div>
  )
}

const FeedEpisodeRow = memo(function FeedEpisodeRow({
  episode,
  podcastTitle,
  podcastCover,
  queue,
}: {
  episode: RssEpisode
  podcastTitle: string
  podcastCover: string
  queue: PlaybackTrack[]
}) {
  const player = useAudioPlayer()
  const track = useMemo(
    () => episodeTrack(episode, podcastTitle, podcastCover),
    [episode, podcastTitle, podcastCover],
  )
  const current = player.isCurrent(track.id)
  const isPlaying = current && player.playing
  const [savedProgress, setSavedProgress] = useState<PlaybackProgress | null>(
    null,
  )

  useEffect(() => {
    setSavedProgress(getPlaybackProgress(track.id))
  }, [track.id, current])

  function handleDownload() {
    if (!episode.audioUrl) return
    if (isWeChatBrowser()) {
      signalWeChatDownloadBlocked(episode.audioUrl)
      return
    }
    const filename = track.filename || `${episode.title}.mp3`
    if (isXiaoyuzhouCdnUrl(episode.audioUrl)) {
      void downloadFromCdn(
        episode.audioUrl,
        filename,
        downloadHref(episode.audioUrl, filename),
      )
      return
    }
    const anchor = document.createElement('a')
    anchor.href = episode.audioUrl
    anchor.download = filename
    anchor.target = '_blank'
    anchor.rel = 'noopener noreferrer'
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }

  return (
    <div className="py-4">
      <div className="flex items-start gap-3.5">
        <Cover
          src={episode.imageUrl || podcastCover}
          alt=""
          className="size-13 shrink-0 rounded-[4px]"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-[14.5px] leading-[1.45] font-medium text-foreground">
                {episode.title}
              </p>
              {episode.description ? (
                <p className="mt-1 line-clamp-2 text-[12.5px] leading-5 text-muted-foreground">
                  {episode.description}
                </p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                {episode.pubDate ? (
                  <span>{formatDate(episode.pubDate)}</span>
                ) : null}
                {episode.duration > 0 ? (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3" />
                    {formatDuration(episode.duration)}
                  </span>
                ) : null}
                {episode.audioSize > 0 ? (
                  <span>{formatBytes(episode.audioSize)}</span>
                ) : null}
                {current ? (
                  <span className="inline-flex items-center gap-1 font-medium text-brand">
                    <span
                      className={cn(
                        'size-1.5 rounded-full bg-brand',
                        isPlaying && 'animate-pulse',
                      )}
                    />
                    {isPlaying ? '播放中' : '已暂停'}
                  </span>
                ) : savedProgress ? (
                  <span className="text-brand/85 tabular-nums">
                    已听到 {formatClock(savedProgress.position)}
                  </span>
                ) : null}
                {episode.xiaoyuzhouEid ? (
                  <Link
                    to="/episode/$eid"
                    params={{ eid: episode.xiaoyuzhouEid }}
                    onPointerDown={() =>
                      prefetchXiaoyuzhou(
                        `https://www.xiaoyuzhoufm.com/episode/${episode.xiaoyuzhouEid}`,
                      )
                    }
                    className="font-medium text-brand no-underline hover:underline"
                  >
                    单集档案
                  </Link>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1 self-center">
              {episode.audioUrl ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      current ? player.toggle() : player.play(track, queue)
                    }
                    aria-label={
                      isPlaying
                        ? `暂停 ${episode.title}`
                        : `播放 ${episode.title}`
                    }
                    title={isPlaying ? '暂停' : '播放'}
                    className={cn(
                      'grid size-9 place-items-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
                      current
                        ? 'border-brand bg-brand text-brand-foreground hover:bg-brand/90'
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
                      if (added > 0) {
                        toast.success('已加入待播列表', {
                          description: episode.title,
                        })
                      } else {
                        toast('已在待播列表中', { description: episode.title })
                      }
                    }}
                    aria-label={`加入待播：${episode.title}`}
                    title="加入待播列表"
                    className="hidden size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:grid"
                  >
                    <ListPlus className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    aria-label={`下载音频：${episode.title}`}
                    title="下载音频"
                    className="grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Download className="size-4" />
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {episode.shownotes ? (
            <details className="mt-2 text-left">
              <summary className="cursor-pointer text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-brand">
                查看简介 / Show Notes
              </summary>
              <div
                className="show-notes mt-2 rounded-[5px] border border-border bg-muted/30 px-3.5 py-2.5 text-[13px]"
                dangerouslySetInnerHTML={{ __html: episode.shownotes }}
              />
            </details>
          ) : null}
        </div>
      </div>
    </div>
  )
})
