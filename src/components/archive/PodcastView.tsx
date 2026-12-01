import { memo, useEffect, useMemo, useState, type Ref } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Calendar,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Heart,
  ImageDown,
  ListMusic,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  User,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { useAudioPlayer } from '@/components/AudioPlayer'
import { Cover } from '@/components/Cover'
import { useLibrary } from '@/components/LibraryProvider'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { copyText } from '@/lib/browser'
import {
  formatClock,
  formatCount,
  formatDate,
  formatDuration,
  htmlToText,
} from '@/lib/format'
import {
  getPlaybackProgress,
  type PlaybackProgress,
} from '@/lib/playback-progress'
import { cn } from '@/lib/utils'
import {
  audioFilename,
  avatarFilename,
  coverFilename,
  prefetchXiaoyuzhou,
  type Episode,
  type Podcast,
} from '@/lib/xiaoyuzhou'

import {
  DownloadLink,
  MetaItem,
  guardedDownload,
  isPaid,
  playbackTrack,
  podcastLibraryItem,
  type BatchState,
} from './helpers'

export default function PodcastView({
  podcast,
  episodes,
  hasMore,
  batch,
  identityRef,
  onDownloadAllAudio,
  onDownloadAllCovers,
  onCancelBatch,
}: {
  podcast: Podcast
  episodes: Episode[]
  hasMore: boolean
  batch: BatchState
  identityRef?: Ref<HTMLHeadingElement>
  onDownloadAllAudio: () => void
  onDownloadAllCovers: () => void
  onCancelBatch: () => void
}) {
  const { favorites, toggleFavorite } = useLibrary()
  const player = useAudioPlayer()
  const originalUrl = `https://www.xiaoyuzhoufm.com/podcast/${podcast.pid}`
  const favorited = favorites.some((item) => item.url === originalUrl)
  const downloadableCount = useMemo(
    () =>
      episodes.filter((episode) => episode.audioUrl && !isPaid(episode)).length,
    [episodes],
  )
  const playableTracks = useMemo(
    () =>
      episodes
        .filter((episode) => !isPaid(episode) && Boolean(episode.audioUrl))
        .map(playbackTrack),
    [episodes],
  )

  function handleToggleFavorite() {
    const next = toggleFavorite(podcastLibraryItem(podcast))
    toast.success(next ? '已收藏播客' : '已取消收藏', {
      description: podcast.title,
    })
  }

  function handleAddAllToQueue() {
    const added = player.enqueue(playableTracks)
    if (added > 0) {
      toast.success(`已加入播放列表（${added} 集）`, {
        description: podcast.title,
      })
    } else {
      toast('这些单集已在播放列表中', { description: podcast.title })
    }
  }

  async function handleCopyPodcast() {
    const copied = await copyText(originalUrl)
    if (copied) {
      toast.success('播客链接已复制')
    } else {
      toast.error('复制失败')
    }
  }

  return (
    <>
      <article className="mx-auto max-w-[640px] text-center">
        <div className="cover-frame relative mx-auto aspect-square w-[148px] sm:w-[168px]">
          <Cover
            src={podcast.imageUrl}
            alt={`${podcast.title} 封面`}
            priority
            className="h-full w-full"
          />
          <span className="absolute right-2 bottom-2 rounded-[2px] bg-brand px-1.5 py-0.5 text-[10px] leading-4 font-medium text-brand-foreground shadow-sm">
            {podcast.episodeCount} 集
          </span>
        </div>

        <p className="mt-3 text-[11px] text-muted-foreground">
          播客封面原图 · {podcast.imageExt.toUpperCase()}
        </p>

        <h2
          ref={identityRef}
          className="mx-auto mt-3 max-w-[560px] font-heading text-[24px] leading-[1.35] font-bold tracking-[-0.01em] text-balance text-foreground sm:text-[30px]"
        >
          {podcast.title}
        </h2>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[12px] text-muted-foreground">
          {podcast.author ? (
            <MetaItem icon={<User className="size-3.5" />}>
              {podcast.author}
            </MetaItem>
          ) : null}
          <MetaItem icon={<ListMusic className="size-3.5" />}>
            {formatCount(podcast.subscriptionCount)} 人订阅
          </MetaItem>
          {podcast.latestEpisodePubDate ? (
            <MetaItem icon={<Calendar className="size-3.5" />}>
              {formatDate(podcast.latestEpisodePubDate)} 更新
            </MetaItem>
          ) : null}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button
            type="button"
            onClick={onDownloadAllAudio}
            disabled={batch !== null || downloadableCount === 0}
            className="h-10 rounded-[4px] px-4 text-[13px]"
          >
            {batch?.kind === 'audio' ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                下载中 {batch.current}/{batch.total}
              </>
            ) : (
              <>
                <Download className="size-4" />
                下载全部音频（{downloadableCount}）
              </>
            )}
          </Button>

          {batch !== null ? (
            <Button
              type="button"
              variant="outline"
              onClick={onCancelBatch}
              className="h-10 rounded-[4px] px-3 text-[13px] text-destructive"
            >
              <X className="size-4" />
              取消
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            onClick={handleToggleFavorite}
            aria-pressed={favorited}
            className="h-10 rounded-[4px] px-4 text-[13px]"
          >
            <Heart
              className={cn(
                'size-4',
                favorited && 'fill-current text-brand',
              )}
            />
            {favorited ? '已收藏' : '收藏播客'}
          </Button>

          <Button
            asChild
            variant="outline"
            className="h-10 rounded-[4px] px-4 text-[13px]"
          >
            <DownloadLink
              url={podcast.imageUrl}
              filename={coverFilename(podcast.title, podcast.imageExt)}
            >
              <ImageDown className="size-4" /> 播客封面
            </DownloadLink>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                className="h-10 rounded-[4px] px-3 text-[13px]"
                aria-label="更多操作"
              >
                <MoreHorizontal className="size-4" />
                <span className="hidden sm:inline">更多</span>
                <ChevronDown className="hidden size-3 text-muted-foreground sm:block" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>批量与更多</DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={onDownloadAllCovers}
                  disabled={batch !== null}
                >
                  <ImageDown className="size-4" />
                  {batch?.kind === 'cover'
                    ? `下载封面中 ${batch.current}/${batch.total}`
                    : '下载全部单集封面'}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleCopyPodcast()}>
                  <Copy className="size-4" /> 复制播客链接
                </DropdownMenuItem>
              </DropdownMenuGroup>
              {podcast.podcasters.some((person) => person.avatar) ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>主播头像原图</DropdownMenuLabel>
                    {podcast.podcasters.map((person) =>
                      person.avatar ? (
                        <DropdownMenuItem
                          key={`${person.nickname}-${person.avatar.url}`}
                          onClick={() =>
                            guardedDownload(
                              person.avatar!.url,
                              avatarFilename(person.nickname, person.avatar!.ext),
                            )
                          }
                        >
                          <ImageDown className="size-4" /> {person.nickname}
                        </DropdownMenuItem>
                      ) : null,
                    )}
                  </DropdownMenuGroup>
                </>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => window.open(originalUrl, '_blank', 'noopener')}
              >
                <ExternalLink className="size-4" /> 打开小宇宙原页
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {podcast.description ? (
          <details className="group mt-6 border-t border-border pt-4 text-left">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[13px] font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <FileText className="size-3.5" />
                播客简介
              </span>
              <ChevronDown className="size-4 transition group-open:rotate-180" />
            </summary>
            <div className="mt-3 max-h-60 overflow-y-auto pr-2 text-[13px] leading-[1.8] whitespace-pre-wrap text-muted-foreground">
              {podcast.description}
            </div>
          </details>
        ) : null}
      </article>

      <section className="mx-auto mt-10 max-w-[700px] border-t border-border pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="font-heading text-[18px] font-bold tracking-[-0.01em]">
              最新单集
            </h3>
            <p className="mt-1 text-[12px] text-muted-foreground">
              公开页面可读取的最新 {episodes.length} 集，逐集下载或批量带走。
            </p>
          </div>
          {hasMore ? (
            <span className="text-[11px] text-muted-foreground">
              共 {podcast.episodeCount} 集 · 展示最新 {episodes.length} 集
            </span>
          ) : null}
        </div>

        <div className="mt-2">
          {episodes.map((episode, index) => (
            <EpisodeRow
              key={episode.eid || `${episode.title}-${index}`}
              episode={episode}
            />
          ))}
          {episodes.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-muted-foreground">
              这个播客暂时没有公开单集。
            </p>
          ) : null}
        </div>

        {playableTracks.length > 0 ? (
          <div className="mt-3 flex justify-center">
            <Button
              type="button"
              variant="outline"
              onClick={handleAddAllToQueue}
              className="h-9 rounded-[4px] px-3.5 text-[13px]"
            >
              <ListPlus className="size-4" />
              加入播放列表（{playableTracks.length}）
            </Button>
          </div>
        ) : null}

        {hasMore ? (
          <div className="border-t border-border pt-3 text-[11px] leading-6 text-muted-foreground">
            小宇宙的公开网页只返回最新 {episodes.length} 集。更多历史单集需要登录后在小宇宙 App
            内访问，本工具不收集账号信息。
          </div>
        ) : null}
      </section>
    </>
  )
}

const EpisodeRow = memo(function EpisodeRow({
  episode,
}: {
  episode: Episode
}) {
  const player = useAudioPlayer()
  const paid = isPaid(episode)
  const playable = !paid && Boolean(episode.audioUrl)
  const current = player.isCurrent(episode.eid)
  const isPlaying = current && player.playing
  const blurb = useMemo(
    () => (episode.description ? htmlToText(episode.description).trim() : ''),
    [episode.description],
  )
  const [savedProgress, setSavedProgress] = useState<PlaybackProgress | null>(
    null,
  )

  useEffect(() => {
    setSavedProgress(getPlaybackProgress(episode.eid))
  }, [episode.eid, current])

  function handleEnqueue() {
    const added = player.enqueue(playbackTrack(episode))
    if (added > 0) {
      toast.success('已加入待播列表', { description: episode.title })
    } else {
      toast('已在待播列表中', { description: episode.title })
    }
  }

  return (
    <div className="group relative flex gap-3.5 border-b border-border py-5 transition-colors last:border-b-0 hover:bg-muted/25 sm:gap-4">
      {episode.eid ? (
        <Link
          to="/episode/$eid"
          params={{ eid: episode.eid }}
          onPointerDown={() =>
            prefetchXiaoyuzhou(
              `https://www.xiaoyuzhoufm.com/episode/${episode.eid}`,
            )
          }
          aria-label={`查看单集：${episode.title}`}
          className="absolute inset-0 z-0 rounded-[4px] focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-inset focus-visible:outline-none"
        />
      ) : null}

      <Cover
        src={episode.thumbnailUrl || episode.imageUrl}
        alt=""
        className="size-14 shrink-0 rounded-[4px]"
      />

      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[15px] leading-[1.5] font-medium text-foreground transition-colors group-hover:text-brand">
          {episode.title}
        </p>
        {blurb ? (
          <p className="mt-1 line-clamp-2 text-[13px] leading-[1.65] text-muted-foreground">
            {blurb}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3" />
            {formatDuration(episode.duration)}
          </span>
          {episode.pubDate ? <span>{formatDate(episode.pubDate)}</span> : null}
          <span className="inline-flex items-center gap-1">
            <Play className="size-3" />
            {formatCount(episode.playCount)}
          </span>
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
          {paid ? (
            <span className="font-medium text-destructive">付费 / 受限</span>
          ) : null}
        </div>
      </div>

      <div className="pointer-events-none relative z-10 flex shrink-0 items-center gap-1 self-center [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
        {playable ? (
          <button
            type="button"
            onClick={() =>
              current ? player.toggle() : player.play(playbackTrack(episode))
            }
            aria-label={
              isPlaying ? `暂停 ${episode.title}` : `播放 ${episode.title}`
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
        ) : (
          <span
            className="grid size-9 place-items-center rounded-full border border-border text-muted-foreground/35"
            title="付费或受限内容"
            aria-label="付费内容不可播放或下载"
          >
            <Download className="size-4" />
          </span>
        )}

        {playable ? (
          <button
            type="button"
            onClick={handleEnqueue}
            aria-label={`将 ${episode.title} 加入待播列表`}
            title="加入待播列表"
            className="hidden size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none sm:grid"
          >
            <ListPlus className="size-4" />
          </button>
        ) : null}

        {!paid && episode.audioUrl ? (
          <DownloadLink
            url={episode.audioUrl}
            filename={audioFilename(episode)}
            aria-label={`下载 ${episode.title} 的音频`}
            title="下载音频"
            className="hidden size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:grid"
          >
            <Download className="size-4" />
          </DownloadLink>
        ) : null}

        {episode.imageUrl ? (
          <DownloadLink
            url={episode.imageUrl}
            filename={coverFilename(episode.title, episode.imageExt)}
            aria-label={`下载 ${episode.title} 的封面`}
            title="下载单集封面"
            className="hidden size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:grid"
          >
            <ImageDown className="size-4" />
          </DownloadLink>
        ) : null}

        {playable || (!paid && episode.audioUrl) || episode.imageUrl ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`${episode.title} 的更多操作`}
                title="更多操作"
                className="grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none sm:hidden"
              >
                <MoreHorizontal className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {playable ? (
                <DropdownMenuItem onClick={handleEnqueue}>
                  <ListPlus className="size-4" /> 加入待播列表
                </DropdownMenuItem>
              ) : null}
              {!paid && episode.audioUrl ? (
                <DropdownMenuItem
                  onClick={() =>
                    guardedDownload(episode.audioUrl, audioFilename(episode))
                  }
                >
                  <Download className="size-4" /> 下载音频
                </DropdownMenuItem>
              ) : null}
              {episode.imageUrl ? (
                <DropdownMenuItem
                  onClick={() =>
                    guardedDownload(
                      episode.imageUrl,
                      coverFilename(episode.title, episode.imageExt),
                    )
                  }
                >
                  <ImageDown className="size-4" /> 下载封面
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  )
})
