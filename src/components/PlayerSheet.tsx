import { Drawer } from '@base-ui/react/drawer'
import {
  AudioLines,
  Captions,
  List,
  Loader2,
  Moon,
  Pause,
  Play,
  X,
} from 'lucide-react'
import { Suspense, lazy, useEffect, useRef, useState } from 'react'

import { formatClock, formatDuration } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  SLEEP_OPTIONS,
  SkipButton,
  useAudioPlayer,
  useAudioProgress,
} from './AudioPlayer'

const LazyTranscriptPanel = lazy(() => import('./TranscriptPanel'))

/** Fraction of the viewport the player sheet occupies. */
const DRAWER_SNAP_POINT = 0.6

/** Full player in a bottom sheet, opened from the mini bar. */
export default function PlayerSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const {
    track,
    playing,
    loading,
    queue,
    rate,
    sleepUntil,
    toggle,
    seek,
    skip,
    cycleRate,
    startSleep,
    cancelSleep,
    clearQueue,
    removeFromQueue,
    play,
  } = useAudioPlayer()
  const { currentTime, duration, buffered } = useAudioProgress()

  // The upper half of the sheet: now playing, the queue, or transcript.
  const [panel, setPanel] = useState<'queue' | 'transcribe' | null>(null)
  const [seeking, setSeeking] = useState(false)
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const [sleepNow, setSleepNow] = useState(() => Date.now())
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false)
  const sleepMenuRef = useRef<HTMLDivElement | null>(null)
  const scrubbingRef = useRef(false)

  useEffect(() => {
    if (!sleepMenuOpen) {
      return
    }

    const closeOnOutside = (event: PointerEvent) => {
      if (!sleepMenuRef.current?.contains(event.target as Node)) {
        setSleepMenuOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Close only the menu; the drawer stays open.
        event.stopPropagation()
        setSleepMenuOpen(false)
      }
    }

    document.addEventListener('pointerdown', closeOnOutside)
    window.addEventListener('keydown', closeOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      window.removeEventListener('keydown', closeOnEscape, true)
    }
  }, [sleepMenuOpen])

  useEffect(() => {
    if (!open || !sleepUntil) {
      return
    }
    setSleepNow(Date.now())
    const interval = window.setInterval(() => setSleepNow(Date.now()), 5_000)
    return () => window.clearInterval(interval)
  }, [open, sleepUntil])

  // A pointer released outside the scrubber should still restore its size.
  useEffect(() => {
    if (!seeking) {
      return
    }

    const stopSeeking = () => setSeeking(false)
    window.addEventListener('pointerup', stopSeeking)
    window.addEventListener('pointercancel', stopSeeking)
    return () => {
      window.removeEventListener('pointerup', stopSeeking)
      window.removeEventListener('pointercancel', stopSeeking)
    }
  }, [seeking])

  if (!track) {
    return null
  }

  const total = duration || track.duration || 0
  const shownTime = scrubTime ?? currentTime
  const percent = total > 0 ? Math.min(100, (shownTime / total) * 100) : 0
  const bufferedPercent =
    total > 0 ? Math.min(100, (buffered / total) * 100) : 0
  const remaining = Math.max(0, total - shownTime)
  const sleepMinutesLeft = sleepUntil
    ? Math.max(1, Math.ceil((sleepUntil - sleepNow) / 60_000))
    : null

  const commitScrub = () => {
    setSeeking(false)
    if (!scrubbingRef.current) {
      return
    }
    scrubbingRef.current = false
    if (scrubTime !== null) {
      seek(scrubTime)
      setScrubTime(null)
    }
  }

  const preloadTranscript = () => {
    void import('./TranscriptPanel')
  }

  return (
    <Drawer.Root
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) {
          setPanel(null)
          setSleepMenuOpen(false)
        }
      }}
      snapPoints={[DRAWER_SNAP_POINT]}
      snapPoint={DRAWER_SNAP_POINT}
      // The sheet keeps a fixed height; dragging the handle down still dismisses.
      onSnapPointChange={() => {}}
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="player-drawer-backdrop fixed inset-0 z-50 bg-black" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          <Drawer.Popup className="player-drawer-popup h-[72dvh] w-full max-w-[480px] overflow-hidden rounded-t-[16px] border border-b-0 border-border bg-background shadow-[0_-24px_60px_-24px_rgb(0_0_0/0.45)] outline-none sm:mb-4 sm:rounded-[12px] sm:border-b md:mb-0 md:h-[88dvh] md:max-h-[760px] md:w-[520px] md:max-w-[calc(100vw-2rem)] md:rounded-[12px] md:border-b md:shadow-[0_-24px_60px_-24px_rgb(0_0_0/0.45)]">
            {/* Only the handle starts a swipe; the content below opts out. */}
            <div
              className="flex h-7 shrink-0 cursor-grab touch-none items-center justify-center select-none active:cursor-grabbing"
              aria-hidden="true"
            >
              <span className="h-1 w-10 rounded-full bg-border" />
            </div>

            <Drawer.Content
              data-base-ui-swipe-ignore
              className="flex min-h-0 flex-1 flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:px-7 md:pt-1"
            >
              <Drawer.Title className="sr-only">
                正在播放：{track.title}
              </Drawer.Title>
              <Drawer.Description className="sr-only">
                播放进度、倍速与播放列表
              </Drawer.Description>

              {panel === 'queue' ? (
                <div className="flex min-h-0 flex-1 flex-col pt-1">
                  <div className="flex items-center justify-between">
                    <h3 className="font-heading text-[16px] font-bold tracking-[-0.01em] text-foreground">
                      队列
                      {queue.length > 0 ? (
                        <span className="ml-1.5 text-[12px] font-normal text-muted-foreground tabular-nums">
                          ({queue.length})
                        </span>
                      ) : null}
                    </h3>
                    <button
                      type="button"
                      onClick={clearQueue}
                      disabled={queue.length <= 1}
                      className="rounded-[3px] px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                    >
                      清除
                    </button>
                  </div>

                  <div className="mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain">
                    {queue.length > 0 ? (
                      queue.map((item) => {
                        const active = item.id === track.id
                        return (
                          <div
                            key={item.id}
                            className={cn(
                              'group flex items-center gap-1 rounded-[4px] transition-colors hover:bg-muted',
                              active && 'bg-brand-muted/70 hover:bg-brand-muted',
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => (active ? toggle() : play(item))}
                              className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left"
                            >
                              <span className="size-10 shrink-0 overflow-hidden rounded-[4px] bg-muted">
                                {item.cover ? (
                                  <img
                                    src={item.cover}
                                    alt=""
                                    className="size-full object-cover"
                                    referrerPolicy="no-referrer"
                                    decoding="async"
                                  />
                                ) : null}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span
                                  className={cn(
                                    'block truncate text-[13px] leading-5 font-medium',
                                    active ? 'text-brand' : 'text-foreground',
                                  )}
                                >
                                  {item.title}
                                </span>
                                <span className="block truncate text-[11px] leading-4 text-muted-foreground">
                                  {item.podcast}
                                  {item.duration > 0
                                    ? ` · ${formatDuration(item.duration)}`
                                    : ''}
                                </span>
                              </span>
                              {active ? (
                                <AudioLines
                                  className="size-4 shrink-0 text-brand"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                            {!active ? (
                              <button
                                type="button"
                                onClick={() => removeFromQueue(item.id)}
                                aria-label={`从队列移除 ${item.title}`}
                                title="从队列移除"
                                className="mr-1 grid size-7 shrink-0 place-items-center rounded-[4px] text-muted-foreground/60 opacity-100 transition-colors hover:bg-background hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                              >
                                <X className="size-3.5" />
                              </button>
                            ) : null}
                          </div>
                        )
                      })
                    ) : (
                      <p className="py-8 text-center text-[12px] text-muted-foreground">
                        队列是空的。
                      </p>
                    )}
                  </div>
                </div>
              ) : panel === 'transcribe' ? (
                <Suspense
                  fallback={
                    <div className="flex min-h-0 flex-1 items-center justify-center">
                      <Loader2 className="size-5 animate-spin text-muted-foreground" />
                    </div>
                  }
                >
                  <LazyTranscriptPanel
                    key={track.id}
                    track={track}
                    currentTime={currentTime}
                    playing={playing}
                    onSeek={seek}
                  />
                </Suspense>
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto pt-1">
                  <div className="flex min-h-full flex-col justify-center py-2 md:py-1">
                    <div className="mx-auto aspect-square w-[min(42vw,200px)] overflow-hidden rounded-[8px] bg-muted shadow-[0_18px_40px_-24px_rgb(0_0_0/0.5)] md:w-[clamp(100px,15dvh,144px)]">
                      {track.cover ? (
                        <img
                          src={track.cover}
                          alt=""
                          className="size-full object-cover"
                          referrerPolicy="no-referrer"
                          decoding="async"
                        />
                      ) : null}
                    </div>

                    <p className="mt-4 text-[11px] font-medium text-brand">
                      {track.podcast}
                    </p>
                    <h2 className="mt-1 line-clamp-2 text-[17px] leading-6 font-semibold tracking-[-0.01em] text-foreground">
                      {track.title}
                    </h2>
                  </div>
                </div>
              )}

              <div className="shrink-0">
                <div
                  className={cn(
                    'relative mt-3 h-5 w-full origin-center transition-transform duration-150',
                    seeking && 'scale-y-[1.7]',
                  )}
                >
                  <div
                    className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-muted"
                    aria-hidden="true"
                  >
                    {bufferedPercent > 0 ? (
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-foreground/15"
                        style={{ width: `${bufferedPercent}%` }}
                      />
                    ) : null}
                    <div
                      className="relative h-full rounded-full bg-brand"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={total || 0}
                    step={0.1}
                    value={Math.min(shownTime, total || shownTime)}
                    onPointerDown={() => {
                      scrubbingRef.current = true
                      setSeeking(true)
                    }}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      if (scrubbingRef.current) {
                        setScrubTime(next)
                      } else {
                        seek(next)
                      }
                    }}
                    onPointerUp={commitScrub}
                    onPointerCancel={commitScrub}
                    onLostPointerCapture={commitScrub}
                    onBlur={commitScrub}
                    aria-label="播放进度"
                    aria-valuetext={`${formatClock(shownTime)} / ${formatClock(total)}`}
                    className="player-seek absolute inset-0 h-5 w-full"
                  />
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>{formatClock(shownTime)}</span>
                  <span>-{formatClock(remaining)}</span>
                </div>

                <div className="mt-3 grid grid-cols-5 items-center justify-items-center gap-1">
                  <button
                    type="button"
                    onClick={cycleRate}
                    aria-label={`播放速度 ${rate} 倍`}
                    title="切换播放速度"
                    className="grid h-11 min-w-11 place-items-center rounded-full px-2 text-[12px] font-semibold text-muted-foreground tabular-nums transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
                  >
                    {rate}×
                  </button>
                  <SkipButton
                    large
                    seconds={15}
                    direction="back"
                    onClick={() => skip(-15)}
                  />
                  <button
                    type="button"
                    onClick={toggle}
                    aria-label={playing ? '暂停' : '播放'}
                    title={playing ? '暂停' : '播放'}
                    className="grid size-14 place-items-center rounded-full bg-brand text-brand-foreground transition-[background-color,transform] duration-150 hover:bg-brand/90 active:scale-95 focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
                  >
                    {loading ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : playing ? (
                      <Pause className="size-5 fill-current" />
                    ) : (
                      <Play className="ml-0.5 size-5 fill-current" />
                    )}
                  </button>
                  <SkipButton
                    large
                    seconds={30}
                    direction="forward"
                    onClick={() => skip(30)}
                  />

                  <div ref={sleepMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setSleepMenuOpen((current) => !current)}
                      aria-label={
                        sleepMinutesLeft !== null
                          ? `睡眠定时，${sleepMinutesLeft} 分钟后暂停`
                          : '睡眠定时'
                      }
                      aria-haspopup="menu"
                      aria-expanded={sleepMenuOpen}
                      title={
                        sleepMinutesLeft !== null
                          ? `睡眠定时：${sleepMinutesLeft} 分钟后暂停`
                          : '睡眠定时'
                      }
                      className={cn(
                        'grid h-11 min-w-11 place-items-center rounded-full px-2 text-[12px] font-semibold tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
                        sleepMinutesLeft !== null
                          ? 'text-brand hover:bg-brand-muted/70'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      {sleepMinutesLeft !== null ? (
                        `${sleepMinutesLeft}′`
                      ) : (
                        <Moon className="size-5" strokeWidth={1.7} />
                      )}
                    </button>

                    {sleepMenuOpen ? (
                      <div
                        role="menu"
                        aria-label="睡眠定时"
                        className="absolute right-0 bottom-full z-10 mb-2 w-44 rounded-[6px] border border-border bg-background p-1 shadow-[0_12px_32px_-16px_rgb(0_0_0/0.45)]"
                      >
                        <p className="px-2 py-1 text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
                          睡眠定时
                        </p>
                        <div className="grid grid-cols-2 gap-1">
                          {SLEEP_OPTIONS.map((minutes) => (
                            <button
                              key={minutes}
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                startSleep(minutes)
                                setSleepMenuOpen(false)
                              }}
                              className="rounded-[4px] px-2 py-2 text-[12px] text-foreground transition-colors hover:bg-muted"
                            >
                              {minutes} 分钟
                            </button>
                          ))}
                        </div>
                        {sleepMinutesLeft !== null ? (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              cancelSleep()
                              setSleepMenuOpen(false)
                            }}
                            className="mt-1 w-full rounded-[4px] px-2 py-2 text-left text-[12px] text-destructive transition-colors hover:bg-muted"
                          >
                            关闭定时
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Secondary actions live on their own centered row. */}
                <div className="mt-1 flex h-10 items-center justify-around">
                  <button
                    type="button"
                    onClick={() =>
                      setPanel((current) =>
                        current === 'transcribe' ? null : 'transcribe',
                      )
                    }
                    onPointerEnter={preloadTranscript}
                    onFocus={preloadTranscript}
                    aria-label={panel === 'transcribe' ? '收起转译' : '转译'}
                    aria-pressed={panel === 'transcribe'}
                    title={panel === 'transcribe' ? '收起转译' : '转译'}
                    className={cn(
                      'grid size-10 place-items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
                      panel === 'transcribe'
                        ? 'bg-brand-muted text-brand hover:bg-brand-muted/80'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <Captions className="size-5" strokeWidth={1.8} />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setPanel((current) =>
                        current === 'queue' ? null : 'queue',
                      )
                    }
                    aria-label={panel === 'queue' ? '收起播放列表' : '播放列表'}
                    aria-pressed={panel === 'queue'}
                    title={panel === 'queue' ? '收起播放列表' : '播放列表'}
                    className={cn(
                      'relative grid size-10 place-items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
                      panel === 'queue'
                        ? 'bg-brand-muted text-brand hover:bg-brand-muted/80'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <List className="size-5" strokeWidth={1.8} />
                    {queue.length > 1 ? (
                      <span className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] leading-4 font-semibold text-brand-foreground tabular-nums">
                        {queue.length}
                      </span>
                    ) : null}
                  </button>
                </div>
              </div>
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
