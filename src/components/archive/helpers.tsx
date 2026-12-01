import type { ComponentProps, ReactNode } from 'react'

import type { PlaybackTrack } from '@/components/AudioPlayer'
import { downloadFromCdn } from '@/lib/browser'
import type { LibraryItem } from '@/lib/library'
import { isWeChatBrowser, signalWeChatDownloadBlocked } from '@/lib/wechat'
import {
  audioFilename,
  downloadHref,
  type Episode,
  type Podcast,
  type ResolvedData,
} from '@/lib/xiaoyuzhou'

export type BatchState = {
  kind: 'audio' | 'cover'
  current: number
  total: number
} | null

export function canonicalUrl(data: ResolvedData): string {
  return data.kind === 'episode'
    ? `https://www.xiaoyuzhoufm.com/episode/${data.episode.eid}`
    : `https://www.xiaoyuzhoufm.com/podcast/${data.podcast.pid}`
}

export function recentlyResolved(data: ResolvedData): LibraryItem {
  if (data.kind === 'episode') {
    return {
      url: canonicalUrl(data),
      title: data.episode.title,
      subtitle: data.episode.podcast.title,
      kind: 'episode',
      image: data.episode.thumbnailUrl || data.episode.imageUrl,
      at: Date.now(),
    }
  }

  return {
    url: canonicalUrl(data),
    title: data.podcast.title,
    subtitle: data.podcast.author,
    kind: 'podcast',
    image: data.podcast.thumbnailUrl || data.podcast.imageUrl,
    at: Date.now(),
  }
}

export function isPaid(episode: Episode): boolean {
  return episode.payType !== 'FREE' || episode.isPrivate
}

/** Favorites always point at the show, never at a single episode. */
export function podcastLibraryItem(
  podcast: Pick<
    Podcast,
    'pid' | 'title' | 'author' | 'imageUrl' | 'thumbnailUrl'
  >,
): LibraryItem {
  return {
    url: `https://www.xiaoyuzhoufm.com/podcast/${podcast.pid}`,
    title: podcast.title,
    subtitle: podcast.author,
    kind: 'podcast',
    image: podcast.thumbnailUrl || podcast.imageUrl,
    at: Date.now(),
  }
}

/** The episode as the global player needs it. Paid episodes never get here. */
export function playbackTrack(episode: Episode): PlaybackTrack {
  return {
    id: episode.eid,
    title: episode.title,
    podcast: episode.podcast.title,
    cover: episode.thumbnailUrl || episode.imageUrl,
    src: episode.audioUrl,
    duration: episode.duration,
    filename: audioFilename(episode),
  }
}

/** Downloads cannot start inside WeChat's webview; explain instead of failing. */
export function guardedDownload(url: string, filename: string): void {
  if (isWeChatBrowser()) {
    signalWeChatDownloadBlocked(url)
    return
  }
  // Pull the file straight from the CDN; the proxy route is only a fallback.
  void downloadFromCdn(url, filename, downloadHref(url, filename))
}

/** An anchor download that hands over to the WeChat explanation when needed. */
export function DownloadLink({
  url,
  filename,
  onClick,
  children,
  ...props
}: Omit<ComponentProps<'a'>, 'href'> & { url: string; filename: string }) {
  return (
    <a
      href={downloadHref(url, filename)}
      {...props}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) {
          return
        }
        event.preventDefault()
        guardedDownload(url, filename)
      }}
    >
      {children}
    </a>
  )
}

export function MetaItem({
  icon,
  children,
}: {
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1">
      {icon}
      {children}
    </span>
  )
}

export function SectionHeading({
  title,
  aside,
}: {
  title: string
  aside?: ReactNode
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="font-heading text-[15px] font-bold tracking-[-0.01em] text-foreground">
        {title}
      </h3>
      {aside}
    </div>
  )
}
