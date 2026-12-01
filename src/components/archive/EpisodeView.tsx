import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from 'react'
import { Link } from '@tanstack/react-router'
import {
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  HardDrive,
  Heart,
  ImageDown,
  ListPlus,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
} from 'lucide-react'
import { toast } from 'sonner'

import { useAudioPlayer } from '@/components/AudioPlayer'
import { Cover } from '@/components/Cover'
import { useLibrary } from '@/components/LibraryProvider'
import { Badge } from '@/components/ui/badge'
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
import { copyText, downloadText } from '@/lib/browser'
import {
  formatBytes,
  formatClock,
  formatCount,
  formatDate,
  formatDuration,
  htmlToText,
} from '@/lib/format'
import { sanitizeHtml } from '@/lib/sanitize'
import { cn } from '@/lib/utils'
import { isWeChatBrowser, signalWeChatDownloadBlocked } from '@/lib/wechat'
import {
  audioFilename,
  coverFilename,
  notesFilename,
  prefetchXiaoyuzhou,
  type CommentReply,
  type Episode,
  type EpisodeComment,
} from '@/lib/xiaoyuzhou'

import {
  DownloadLink,
  MetaItem,
  SectionHeading,
  isPaid,
  playbackTrack,
  podcastLibraryItem,
} from './helpers'

export default function EpisodeView({
  episode,
  comments,
  identityRef,
}: {
  episode: Episode
  comments: EpisodeComment[]
  identityRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <>
      <EpisodeResult episode={episode} identityRef={identityRef} />
      <EpisodeShownotes episode={episode} shownotes={episode.shownotes} />
      <EpisodeComments
        comments={comments}
        total={episode.commentCount}
        episodeId={episode.eid}
      />
    </>
  )
}

function EpisodeResult({
  episode,
  identityRef,
}: {
  episode: Episode
  identityRef?: Ref<HTMLHeadingElement>
}) {
  const player = useAudioPlayer()
  const { favorites, toggleFavorite } = useLibrary()
  const description = useMemo(
    () =>
      episode.shownotes ? htmlToText(episode.shownotes) : episode.description,
    [episode.shownotes, episode.description],
  )
  const paid = isPaid(episode)
  const playable = !paid && Boolean(episode.audioUrl)
  const current = player.isCurrent(episode.eid)
  const isPlaying = current && player.playing
  const audioName = episode.audioUrl ? audioFilename(episode) : ''
  const originalUrl = `https://www.xiaoyuzhoufm.com/episode/${episode.eid}`
  const favoriteUrl = `https://www.xiaoyuzhoufm.com/podcast/${episode.podcast.pid}`
  const favorited = favorites.some((item) => item.url === favoriteUrl)

  function handleToggleFavorite() {
    const next = toggleFavorite(podcastLibraryItem(episode.podcast))
    toast.success(next ? '已收藏播客' : '已取消收藏', {
      description: episode.podcast.title,
    })
  }

  function handleEnqueue() {
    const added = player.enqueue(playbackTrack(episode))
    if (added > 0) {
      toast.success('已加入待播列表', { description: episode.title })
    } else {
      toast('已在待播列表中', { description: episode.title })
    }
  }

  async function handleCopyAudio() {
    const copied = await copyText(episode.audioUrl)
    if (copied) {
      toast.success('音频直链已复制')
    } else {
      toast.error('复制失败，请手动打开音频地址')
    }
  }

  function handleDownloadNotes() {
    if (isWeChatBrowser()) {
      signalWeChatDownloadBlocked()
      return
    }

    const content = [
      episode.title,
      `${episode.podcast.title}${episode.podcast.author ? ` · ${episode.podcast.author}` : ''}`,
      formatDate(episode.pubDate),
      originalUrl,
      '',
      description || '这期节目没有公开简介。',
    ].join('\n')

    downloadText(notesFilename(episode.title), content)
    toast.success('节目简介已保存')
  }

  return (
    <article className="mx-auto max-w-[640px] text-center">
      <div className="cover-frame mx-auto aspect-square w-[132px] sm:w-[148px]">
        <Cover
          src={episode.imageUrl}
          alt={`${episode.title} 封面`}
          priority
          className="h-full w-full"
        />
      </div>

      <p className="mt-3 text-[11px] text-muted-foreground">
        原图封面 · {episode.imageExt.toUpperCase()}
      </p>

      <h2
        ref={identityRef}
        className="mx-auto mt-3 max-w-[560px] font-heading text-[22px] leading-[1.4] font-bold tracking-[-0.01em] text-balance text-foreground sm:text-[26px]"
      >
        {episode.title}
      </h2>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {episode.podcast.pid ? (
          <Link
            to="/podcast/$pid"
            params={{ pid: episode.podcast.pid }}
            onPointerDown={() =>
              prefetchXiaoyuzhou(
                `https://www.xiaoyuzhoufm.com/podcast/${episode.podcast.pid}`,
              )
            }
            className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-brand no-underline transition-colors hover:text-brand/75"
          >
            <Cover
              src={episode.podcast.thumbnailUrl || episode.podcast.imageUrl}
              alt=""
              className="size-[18px] shrink-0 rounded-full"
            />
            <span className="max-w-60 truncate">{episode.podcast.title}</span>
          </Link>
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-brand">
            <Cover
              src={episode.podcast.thumbnailUrl || episode.podcast.imageUrl}
              alt=""
              className="size-[18px] shrink-0 rounded-full"
            />
            <span className="max-w-60 truncate">{episode.podcast.title}</span>
          </span>
        )}
        {episode.podcast.author ? (
          <span className="text-[12px] text-muted-foreground">
            {episode.podcast.author}
          </span>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5 text-[11px] text-muted-foreground">
        <MetaItem icon={<Clock className="size-3" />}>
          {formatDuration(episode.duration)}
        </MetaItem>
        {episode.pubDate ? (
          <MetaItem icon={<Calendar className="size-3" />}>
            {formatDate(episode.pubDate)}
          </MetaItem>
        ) : null}
        <MetaItem icon={<Play className="size-3" />}>
          {formatCount(episode.playCount)}
        </MetaItem>
        <MetaItem icon={<MessageCircle className="size-3" />}>
          {formatCount(episode.commentCount)}
        </MetaItem>
        <MetaItem icon={<HardDrive className="size-3" />}>
          {episode.audioSize > 0 ? `${formatBytes(episode.audioSize)} · ` : ''}
          {episode.audioExt.toUpperCase()}
        </MetaItem>
      </div>

      <div className="mt-2.5 flex items-center justify-center">
        {paid ? (
          <span className="rounded-[3px] bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
            付费 / 受限
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-[3px] bg-brand-muted px-2 py-0.5 text-[11px] font-medium text-brand">
            <Check className="size-3" />
            {playable ? '可在线播放 · 可下载' : '可公开下载'}
          </span>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
        {playable ? (
          <Button
            onClick={() =>
              current ? player.toggle() : player.play(playbackTrack(episode))
            }
            aria-label={
              isPlaying ? `暂停 ${episode.title}` : `播放 ${episode.title}`
            }
            className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4"
          >
            {current && player.loading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="size-4 fill-current" />
            ) : (
              <Play className="size-4 fill-current" />
            )}
            {isPlaying ? '暂停' : '播放'}
          </Button>
        ) : null}

        <Button
          type="button"
          variant="outline"
          onClick={handleToggleFavorite}
          aria-pressed={favorited}
          className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4"
        >
          <Heart
            className={cn(
              'size-4',
              favorited && 'fill-current text-brand',
            )}
          />
          {favorited ? '已收藏' : '收藏播客'}
        </Button>

        {playable ? (
          <Button
            type="button"
            variant="outline"
            onClick={handleEnqueue}
            className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4"
          >
            <ListPlus className="size-4" />
            加入待播列表
          </Button>
        ) : null}

        {paid ? (
          <Button disabled className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4">
            <Download className="size-4" /> 付费内容不可下载
          </Button>
        ) : episode.audioUrl ? (
          <Button
            asChild
            variant={playable ? 'outline' : 'default'}
            className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4"
          >
            <DownloadLink url={episode.audioUrl} filename={audioName}>
              <Download className="size-4" /> 下载音频
            </DownloadLink>
          </Button>
        ) : (
          <Button disabled className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4">
            <Download className="size-4" /> 暂无音频
          </Button>
        )}

        <Button
          asChild
          variant="outline"
          className="h-10 rounded-[4px] px-3 text-[13px] sm:px-4"
        >
          <DownloadLink
            url={episode.imageUrl}
            filename={coverFilename(episode.title, episode.imageExt)}
          >
            <ImageDown className="size-4" /> 下载封面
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
          <DropdownMenuContent align="center" className="w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel>更多操作</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => void handleCopyAudio()}>
                <Copy className="size-4" /> 复制音频直链
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!description}
                onClick={handleDownloadNotes}
              >
                <FileText className="size-4" /> 下载节目简介
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => window.open(originalUrl, '_blank', 'noopener')}
            >
              <ExternalLink className="size-4" /> 打开小宇宙原页
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  )
}

function EpisodeShownotes({
  episode,
  shownotes,
}: {
  episode: Episode
  shownotes: string
}) {
  const player = useAudioPlayer()
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const html = useMemo(() => sanitizeHtml(shownotes), [shownotes])

  useEffect(() => {
    const element = contentRef.current
    if (!element) {
      return
    }

    const measure = () => setOverflowing(element.scrollHeight > 380)
    measure()

    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [html])

  function seekFromAnchor(anchor: Element): boolean {
    const seconds = Number(anchor.getAttribute('data-timestamp'))
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return false
    }

    if (isPaid(episode) || !episode.audioUrl) {
      toast.error('这期节目暂时无法播放')
      return false
    }

    const label = anchor.textContent?.trim() || formatClock(seconds)
    player.play(playbackTrack(episode), undefined, { position: seconds })
    toast.success(`已跳转到 ${label}`)
    return true
  }

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target
    const anchor = target instanceof Element ? target.closest('a') : null
    if (!anchor) {
      return
    }

    if (anchor.hasAttribute('data-timestamp')) {
      event.preventDefault()
      seekFromAnchor(anchor)
      return
    }

    const href = anchor.getAttribute('href') ?? ''
    if (!/^https?:/i.test(href) || !isWeChatBrowser()) {
      return
    }

    // WeChat blocks leaving the webview for most external pages; offer the
    // address instead of sending the user to a blank screen.
    event.preventDefault()
    toast('微信内无法直接打开外部链接', {
      description: href,
      action: {
        label: '复制链接',
        onClick: () => {
          void copyText(href).then((copied) => {
            if (copied) {
              toast.success('链接已复制')
            } else {
              toast.error('复制失败，请长按链接手动复制')
            }
          })
        },
      },
    })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }
    const target = event.target
    const anchor =
      target instanceof Element
        ? target.closest('a[data-timestamp]')
        : null
    if (!anchor) {
      return
    }
    event.preventDefault()
    seekFromAnchor(anchor)
  }

  if (!html) {
    return null
  }

  return (
    <section className="mx-auto mt-10 max-w-[640px] border-t border-border pt-6">
      <SectionHeading
        title="节目简介"
        aside={
          <span className="text-[10px] tracking-[0.18em] text-muted-foreground/70 uppercase">
            Show notes
          </span>
        }
      />
      <div
        ref={contentRef}
        className={cn(
          'show-notes mt-3',
          overflowing && !expanded && 'notes-fold',
        )}
        data-expanded={expanded}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {overflowing ? (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex items-center gap-1 rounded-[3px] bg-brand-muted px-3 py-1.5 text-[12px] font-medium text-brand transition-colors hover:bg-brand/15"
          >
            {expanded ? '收起 Show Notes' : '展开 Show Notes'}
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform',
                expanded && 'rotate-180',
              )}
            />
          </button>
        </div>
      ) : null}
    </section>
  )
}

function CommentReplyItem({ reply }: { reply: CommentReply }) {
  return (
    <div className="flex gap-2.5">
      <Cover
        src={reply.author.avatar}
        alt=""
        className="mt-0.5 size-6 shrink-0 rounded-full"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
          <span className="text-[12px] font-medium text-foreground/75">
            {reply.author.nickname || '匿名听友'}
          </span>
          {reply.replyTo ? <span>回复 @{reply.replyTo}</span> : null}
          {reply.createdAt ? (
            <time dateTime={reply.createdAt}>{formatDate(reply.createdAt)}</time>
          ) : null}
        </div>
        <p className="mt-1 text-[12.5px] leading-5 break-words whitespace-pre-wrap text-foreground/85">
          {reply.text}
        </p>
        {reply.likeCount > 0 ? (
          <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Heart className="size-3" />
            {formatCount(reply.likeCount)}
          </span>
        ) : null}
      </div>
    </div>
  )
}

function CommentItem({ comment }: { comment: EpisodeComment }) {
  const [expanded, setExpanded] = useState(false)
  const replies = expanded ? comment.replies : comment.replies.slice(0, 2)
  const hiddenReplies = comment.replies.length - replies.length
  const isPodcaster = comment.authorAssociation === 'PODCASTER'

  return (
    <li className="border-t border-border py-5 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex gap-3">
        <Cover
          src={comment.author.avatar}
          alt=""
          className="mt-0.5 size-8 shrink-0 rounded-full"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] font-medium text-foreground/70">
              {comment.author.nickname || '匿名听友'}
            </span>
            {isPodcaster ? (
              <Badge
                variant="secondary"
                className="h-[18px] rounded-[3px] px-1.5 text-[10px]"
              >
                主播
              </Badge>
            ) : null}
            {comment.pinned ? (
              <Badge
                variant="outline"
                className="h-[18px] rounded-[3px] px-1.5 text-[10px]"
              >
                置顶
              </Badge>
            ) : null}
            {comment.createdAt ? (
              <time
                dateTime={comment.createdAt}
                className="text-[11px] text-muted-foreground"
              >
                {formatDate(comment.createdAt)}
              </time>
            ) : null}
            {comment.author.ipLoc ? (
              <span className="text-[11px] text-muted-foreground/60">
                {comment.author.ipLoc}
              </span>
            ) : null}
          </div>

          <p className="mt-1.5 text-[14px] leading-[1.8] break-words whitespace-pre-wrap text-foreground">
            {comment.text}
          </p>

          <div className="mt-1.5 flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Heart className="size-3.5" />
              {formatCount(comment.likeCount)}
            </span>
            {comment.replyCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <MessageCircle className="size-3.5" />
                {formatCount(comment.replyCount)} 条回复
              </span>
            ) : null}
          </div>

          {comment.replies.length > 0 ? (
            <div className="mt-3 space-y-3 rounded-[4px] bg-muted px-3 py-3">
              {replies.map((reply) => (
                <CommentReplyItem key={reply.id} reply={reply} />
              ))}
              {hiddenReplies > 0 ? (
                <button
                  type="button"
                  onClick={() => setExpanded(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand transition-colors hover:underline"
                >
                  <ChevronDown className="size-3" />
                  展开其余 {hiddenReplies} 条回复
                </button>
              ) : null}
              {expanded && comment.replies.length > 2 ? (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand transition-colors hover:underline"
                >
                  <ChevronDown className="size-3 rotate-180" />
                  收起回复
                </button>
              ) : null}
              {comment.replyCount > comment.replies.length ? (
                <p className="text-[11px] text-muted-foreground/70">
                  共 {formatCount(comment.replyCount)} 条回复，公开页面仅展示其中{' '}
                  {comment.replies.length} 条。
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </li>
  )
}

function EpisodeComments({
  comments,
  total,
  episodeId,
}: {
  comments: EpisodeComment[]
  total: number
  episodeId: string
}) {
  if (comments.length === 0) {
    return null
  }

  const shownTotal = Math.max(total, comments.length)

  return (
    <section className="mx-auto mt-10 max-w-[640px] border-t border-border pt-6">
      <SectionHeading
        title="评论"
        aside={
          <span className="text-[11px] text-muted-foreground">
            {formatCount(shownTotal)} 条
          </span>
        }
      />
      <ul className="mt-4">
        {comments.map((comment) => (
          <CommentItem key={comment.id} comment={comment} />
        ))}
      </ul>
      <p className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-4 text-[11px] text-muted-foreground">
        <span>
          公开页面仅展示前 {comments.length} 条评论
          {shownTotal > comments.length
            ? `，共 ${formatCount(shownTotal)} 条。`
            : '。'}
        </span>
        <a
          href={`https://www.xiaoyuzhoufm.com/episode/${episodeId}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-brand no-underline hover:underline"
        >
          在小宇宙查看全部
          <ExternalLink className="size-3" />
        </a>
      </p>
    </section>
  )
}
