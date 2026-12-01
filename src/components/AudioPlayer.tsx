import {
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react'
import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'

import { formatClock } from '@/lib/format'
import {
  clearPlaybackProgress,
  loadPlaybackRate,
  resumePositionFor,
  savePlaybackProgress,
  savePlaybackRate,
} from '@/lib/playback-progress'
import { cn } from '@/lib/utils'

const LazyPlayerSheet = lazy(() => import('./PlayerSheet'))

export interface PlaybackTrack {
  /** Episode id — the same episode plays or pauses on repeat clicks. */
  id: string
  title: string
  podcast: string
  cover: string
  src: string
  /** Duration in seconds from the page data, used before the file loads. */
  duration: number
  /** File name for downloads and the transcript upload, e.g. `标题 - 播客.ext`. */
  filename?: string
}

interface AudioPlayerContextValue {
  track: PlaybackTrack | null
  playing: boolean
  loading: boolean
  /** Session playlist, in display order. */
  queue: PlaybackTrack[]
  rate: number
  /** Timestamp (ms) when sleep timer will pause playback, or null. */
  sleepUntil: number | null
  isCurrent: (id: string) => boolean
  play: (
    track: PlaybackTrack,
    queue?: PlaybackTrack[],
    options?: { position?: number },
  ) => void
  /**
   * Appends tracks to the queue without interrupting playback.
   * Returns how many were newly added (already-queued items are skipped).
   */
  enqueue: (tracks: PlaybackTrack | PlaybackTrack[]) => number
  removeFromQueue: (id: string) => void
  toggle: () => void
  pause: () => void
  seek: (seconds: number) => void
  skip: (delta: number) => void
  cycleRate: () => void
  startSleep: (minutes: number) => void
  cancelSleep: () => void
  clearQueue: () => void
  close: () => void
}

interface AudioProgressContextValue {
  currentTime: number
  duration: number
  buffered: number
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null)
const AudioProgressContext = createContext<AudioProgressContextValue | null>(
  null,
)

export function useAudioPlayer(): AudioPlayerContextValue {
  const value = useContext(AudioPlayerContext)
  if (!value) {
    throw new Error('useAudioPlayer must be used inside <AudioPlayerProvider>')
  }
  return value
}

export function useAudioProgress(): AudioProgressContextValue {
  const value = useContext(AudioProgressContext)
  if (!value) {
    throw new Error(
      'useAudioProgress must be used inside <AudioPlayerProvider>',
    )
  }
  return value
}

export const SLEEP_OPTIONS = [15, 30, 45, 60] as const
const RATES = [1, 1.25, 1.5, 2, 0.75] as const

function dedupeQueue(queue: PlaybackTrack[]): PlaybackTrack[] {
  const seen = new Set<string>()
  return queue.filter((item) => {
    if (seen.has(item.id)) {
      return false
    }
    seen.add(item.id)
    return true
  })
}

function bufferedAhead(audio: HTMLAudioElement): number {
  try {
    const { buffered, currentTime } = audio
    for (let i = 0; i < buffered.length; i += 1) {
      if (buffered.start(i) <= currentTime && currentTime <= buffered.end(i)) {
        return buffered.end(i)
      }
    }
    if (buffered.length > 0) {
      return buffered.end(buffered.length - 1)
    }
  } catch {
    // Ignore TimeRanges errors on detached elements.
  }
  return 0
}

function syncMediaPosition(audio: HTMLAudioElement, rate: number): void {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return
  }
  const dur = audio.duration
  if (!Number.isFinite(dur) || dur <= 0) {
    return
  }
  try {
    navigator.mediaSession.setPositionState({
      duration: dur,
      playbackRate: rate,
      position: Math.min(Math.max(0, audio.currentTime), dur),
    })
  } catch {
    // Some browsers reject setPositionState before metadata settles.
  }
}

export function AudioPlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const trackRef = useRef<PlaybackTrack | null>(null)
  const queueRef = useRef<PlaybackTrack[]>([])
  const pendingPositionRef = useRef<number | null>(null)
  /** Throttles localStorage writes while audio is playing. */
  const lastProgressWriteRef = useRef<{ id: string; at: number }>({
    id: '',
    at: 0,
  })

  const [track, setTrack] = useState<PlaybackTrack | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [queue, setQueue] = useState<PlaybackTrack[]>([])
  const [rate, setRate] = useState(1)
  const [sleepUntil, setSleepUntil] = useState<number | null>(null)

  useEffect(() => {
    setRate(loadPlaybackRate())
  }, [])

  useEffect(() => {
    queueRef.current = queue
  }, [queue])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) {
      audio.defaultPlaybackRate = rate
      audio.playbackRate = rate
      syncMediaPosition(audio, rate)
    }
  }, [rate, track])

  const reportFailure = useCallback((error?: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return
    }
    setPlaying(false)
    setLoading(false)
    toast.error('音频暂时无法播放', {
      description: '可以直接下载后离线收听。',
    })
  }, [])

  /** Flush the current position to localStorage. */
  const persistCurrent = useCallback(() => {
    const audio = audioRef.current
    const current = trackRef.current
    if (!audio || !current) {
      return
    }

    const total =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : current.duration
    savePlaybackProgress(current.id, audio.currentTime, total)
    lastProgressWriteRef.current = { id: current.id, at: Date.now() }
  }, [])

  /** Seek now, or queue the target until metadata arrives. */
  const seekTo = useCallback(
    (audio: HTMLAudioElement, position: number, knownDuration = 0) => {
      const known =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : knownDuration
      const target = Math.max(
        0,
        known > 0 ? Math.min(position, known) : position,
      )
      // Metadata may still be loading; keep the target for that event.
      pendingPositionRef.current = audio.readyState < 1 ? target : null
      try {
        audio.currentTime = target
        setCurrentTime(target)
      } catch {
        pendingPositionRef.current = target
      }
    },
    [],
  )

  const startPlayback = useCallback(
    (audio: HTMLAudioElement) => {
      // A finished track restarts instead of sitting at the very end.
      if (
        audio.ended ||
        (Number.isFinite(audio.duration) &&
          audio.duration > 0 &&
          audio.currentTime >= audio.duration)
      ) {
        audio.currentTime = 0
        setCurrentTime(0)
      }

      setLoading(true)
      const attempt = audio.play()
      if (attempt) {
        attempt.catch((error) => reportFailure(error))
      }
    },
    [reportFailure],
  )

  const commitQueue = useCallback((next: PlaybackTrack[]) => {
    queueRef.current = next
    setQueue(next)
  }, [])

  const play = useCallback(
    (
      next: PlaybackTrack,
      nextQueue?: PlaybackTrack[],
      options?: { position?: number },
    ) => {
      const audio = audioRef.current
      if (!audio) {
        return
      }

      if (nextQueue) {
        commitQueue(
          dedupeQueue(
            nextQueue.some((item) => item.id === next.id)
              ? nextQueue
              : [next, ...nextQueue],
          ),
        )
      } else if (!queueRef.current.some((item) => item.id === next.id)) {
        commitQueue([...queueRef.current, next])
      }

      const isNewTrack = trackRef.current?.id !== next.id

      if (isNewTrack) {
        // Save the outgoing episode before its element is reloaded.
        persistCurrent()
        trackRef.current = next
        setTrack(next)
        setCurrentTime(0)
        setBuffered(0)
        setDuration(next.duration || 0)
        pendingPositionRef.current = null
        audio.src = next.src
        audio.load()
        audio.playbackRate = rate
      }

      const explicitPosition = options?.position
      // A fresh episode picks up where it was left off, unless a shownote
      // timestamp explicitly asks for a moment.
      const resumeAt =
        isNewTrack && explicitPosition === undefined
          ? resumePositionFor(next.id, next.duration || 0)
          : null

      startPlayback(audio)

      // Apply after starting so an ended track does not restart from 0.
      if (explicitPosition !== undefined && Number.isFinite(explicitPosition)) {
        seekTo(audio, explicitPosition, next.duration || 0)
      } else if (resumeAt !== null) {
        seekTo(audio, resumeAt, next.duration || 0)
        toast(`已从 ${formatClock(resumeAt)} 继续播放`, {
          description: next.title,
        })
      }
    },
    [rate, startPlayback, commitQueue, persistCurrent, seekTo],
  )

  const enqueue = useCallback(
    (items: PlaybackTrack | PlaybackTrack[]) => {
      const list = Array.isArray(items) ? items : [items]
      const audio = audioRef.current
      if (!audio || list.length === 0) {
        return 0
      }

      const incoming = dedupeQueue(list)

      // Nothing is loaded yet, so the queue would have no visible home:
      // start the first item and keep the rest waiting behind it.
      if (!trackRef.current) {
        play(incoming[0], incoming)
        return incoming.length
      }

      const existing = new Set(queueRef.current.map((item) => item.id))
      const additions = incoming.filter((item) => !existing.has(item.id))

      if (additions.length > 0) {
        commitQueue([...queueRef.current, ...additions])
      }

      return additions.length
    },
    [play, commitQueue],
  )

  const toggle = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !trackRef.current) {
      return
    }

    if (audio.paused) {
      startPlayback(audio)
    } else {
      audio.pause()
    }
  }, [startPlayback])

  const pause = useCallback(() => {
    audioRef.current?.pause()
  }, [])

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current
      if (!audio) {
        return
      }

      const known =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : (trackRef.current?.duration ?? 0)
      const next = Math.min(Math.max(seconds, 0), known || seconds)

      try {
        audio.currentTime = next
        setCurrentTime(next)
        syncMediaPosition(audio, rate)
      } catch {
        // Seeking before metadata is ready; the browser will catch up.
      }
    },
    [rate],
  )

  const skip = useCallback(
    (delta: number) => {
      const audio = audioRef.current
      if (!audio) {
        return
      }
      seek(audio.currentTime + delta)
    },
    [seek],
  )

  const cycleRate = useCallback(() => {
    setRate((current) => {
      const index = RATES.indexOf(current as (typeof RATES)[number])
      const next = RATES[(index + 1) % RATES.length]
      savePlaybackRate(next)
      return next
    })
  }, [])

  const startSleep = useCallback((minutes: number) => {
    setSleepUntil(Date.now() + minutes * 60_000)
    toast.success(`将在 ${minutes} 分钟后暂停播放`)
  }, [])

  const cancelSleep = useCallback(() => {
    setSleepUntil(null)
    toast('已取消睡眠定时')
  }, [])

  const clearQueue = useCallback(() => {
    const current = trackRef.current
    commitQueue(current ? [current] : [])
  }, [commitQueue])

  const close = useCallback(() => {
    const audio = audioRef.current
    // Closing the bar keeps the spot for the next visit.
    persistCurrent()
    trackRef.current = null
    queueRef.current = []

    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }

    setTrack(null)
    setQueue([])
    setPlaying(false)
    setLoading(false)
    setCurrentTime(0)
    setDuration(0)
    setBuffered(0)
    setSleepUntil(null)
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null
        navigator.mediaSession.playbackState = 'none'
      }
    } catch {
      // Media Session is optional.
    }
  }, [persistCurrent])

  const removeFromQueue = useCallback(
    (id: string) => {
      const list = queueRef.current
      const index = list.findIndex((item) => item.id === id)
      if (index === -1) {
        return
      }
      const next = list.filter((item) => item.id !== id)
      if (trackRef.current?.id !== id) {
        commitQueue(next)
        return
      }

      const replacement = next[index] ?? next[index - 1]
      if (replacement) {
        play(replacement, next)
      } else {
        close()
      }
    },
    [commitQueue, play, close],
  )

  // Keep sleep timer ticking even while the sheet is closed.
  useEffect(() => {
    if (!sleepUntil) {
      return
    }
    const check = () => {
      if (sleepUntil - Date.now() <= 0) {
        audioRef.current?.pause()
        setSleepUntil(null)
        toast.success('睡眠定时结束，已暂停播放')
      }
    }
    check()
    const timer = window.setInterval(check, 1000)
    return () => window.clearInterval(timer)
  }, [sleepUntil])

  // Global playback shortcuts (Space = play/pause, Left/Right = skip) when
  // a track is loaded and focus is not inside a text field or interactive button.
  useEffect(() => {
    if (!track) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target as HTMLElement | null
      if (!target) {
        return
      }
      const tag = target.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
      ) {
        return
      }

      if (event.code === 'Space') {
        if (
          target.closest(
            'button, a, summary, [role="button"], [role="menuitem"], [role="tab"], [role="slider"]',
          )
        ) {
          return
        }
        event.preventDefault()
        toggle()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        skip(-15)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        skip(30)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [track, toggle, skip])

  // A detached <audio> can keep playing if the provider ever unmounts.
  useEffect(() => {
    return () => {
      audioRef.current?.pause()
    }
  }, [])

  // iOS may suspend the page without warning; write the position when the tab
  // is hidden or the app is closed so the next visit can resume.
  useEffect(() => {
    const flush = () => persistCurrent()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flush()
      }
    }

    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [persistCurrent])

  // What the lock screen and hardware media keys show while a track plays.
  useEffect(() => {
    if (
      !track ||
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator)
    ) {
      return
    }

    const session = navigator.mediaSession

    try {
      session.metadata = new MediaMetadata({
        title: track.title,
        artist: track.podcast,
        album: '宇宙备份',
        artwork: track.cover ? [{ src: track.cover }] : [],
      })
    } catch {
      // Metadata is a progressive enhancement.
    }

    const jumpBy = (offset: number) => {
      const current = trackRef.current
      const list = queueRef.current
      if (!current || list.length <= 1) {
        return
      }
      const idx = list.findIndex((item) => item.id === current.id)
      const target = idx >= 0 ? list[idx + offset] : undefined
      if (target) {
        play(target)
      }
    }

    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      [
        'play',
        () => {
          const audio = audioRef.current
          if (audio) {
            startPlayback(audio)
          }
        },
      ],
      [
        'pause',
        () => {
          audioRef.current?.pause()
        },
      ],
      ['seekbackward', (details) => skip(-(details.seekOffset ?? 15))],
      ['seekforward', (details) => skip(details.seekOffset ?? 30)],
      [
        'seekto',
        (details) => {
          if (typeof details.seekTime === 'number') {
            seek(details.seekTime)
          }
        },
      ],
      ['previoustrack', () => jumpBy(-1)],
      ['nexttrack', () => jumpBy(1)],
      ['stop', close],
    ]

    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler)
      } catch {
        // Some actions are not supported in every browser.
      }
    }

    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null)
        } catch {
          // Ignore.
        }
      }
    }
  }, [track, play, skip, seek, close, startPlayback])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return
    }

    try {
      navigator.mediaSession.playbackState = playing
        ? 'playing'
        : track
          ? 'paused'
          : 'none'
    } catch {
      // Ignore.
    }
  }, [playing, track])

  const playerValue = useMemo<AudioPlayerContextValue>(
    () => ({
      track,
      playing,
      loading,
      queue,
      rate,
      sleepUntil,
      isCurrent: (id) => track?.id === id,
      play,
      enqueue,
      removeFromQueue,
      toggle,
      pause,
      seek,
      skip,
      cycleRate,
      startSleep,
      cancelSleep,
      clearQueue,
      close,
    }),
    [
      track,
      playing,
      loading,
      queue,
      rate,
      sleepUntil,
      play,
      enqueue,
      removeFromQueue,
      toggle,
      pause,
      seek,
      skip,
      cycleRate,
      startSleep,
      cancelSleep,
      clearQueue,
      close,
    ],
  )

  const progressValue = useMemo<AudioProgressContextValue>(
    () => ({
      currentTime,
      duration: duration || track?.duration || 0,
      buffered,
    }),
    [currentTime, duration, track?.duration, buffered],
  )

  return (
    <AudioPlayerContext.Provider value={playerValue}>
      <AudioProgressContext.Provider value={progressValue}>
        {children}
        <audio
          ref={audioRef}
          preload="metadata"
          onLoadedMetadata={(event) => {
            const audio = event.currentTarget
            setDuration(
              Number.isFinite(audio.duration) && audio.duration > 0
                ? audio.duration
                : (trackRef.current?.duration ?? 0),
            )
            setBuffered(bufferedAhead(audio))

            const pending = pendingPositionRef.current
            if (pending !== null) {
              pendingPositionRef.current = null
              const known =
                Number.isFinite(audio.duration) && audio.duration > 0
                  ? audio.duration
                  : pending
              const target = Math.min(pending, known)
              try {
                audio.currentTime = target
                setCurrentTime(target)
              } catch {
                // Ignore; the browser keeps the previous position.
              }
            }
            syncMediaPosition(audio, rate)
          }}
          onDurationChange={(event) => {
            const audio = event.currentTarget
            if (Number.isFinite(audio.duration) && audio.duration > 0) {
              setDuration(audio.duration)
              syncMediaPosition(audio, rate)
            }
          }}
          onProgress={(event) => {
            setBuffered(bufferedAhead(event.currentTarget))
          }}
          onTimeUpdate={(event) => {
            const audio = event.currentTarget
            setCurrentTime(audio.currentTime)
            setBuffered(bufferedAhead(audio))

            const current = trackRef.current
            if (!current) {
              return
            }

            // localStorage writes are throttled; five seconds is fine-grained
            // enough for a resume point.
            const now = Date.now()
            const last = lastProgressWriteRef.current
            if (last.id !== current.id || now - last.at >= 5000) {
              savePlaybackProgress(
                current.id,
                audio.currentTime,
                Number.isFinite(audio.duration) && audio.duration > 0
                  ? audio.duration
                  : current.duration,
              )
              lastProgressWriteRef.current = { id: current.id, at: now }
            }
          }}
          onPlay={(event) => {
            setPlaying(true)
            setLoading(false)
            syncMediaPosition(event.currentTarget, rate)
          }}
          onPause={(event) => {
            setPlaying(false)
            persistCurrent()
            syncMediaPosition(event.currentTarget, rate)
          }}
          onWaiting={() => setLoading(true)}
          onPlaying={() => setLoading(false)}
          onCanPlay={() => setLoading(false)}
          onEnded={(event) => {
            const current = trackRef.current
            const list = queueRef.current
            const index = current
              ? list.findIndex((item) => item.id === current.id)
              : -1
            const next = index >= 0 ? list[index + 1] : undefined

            // A finished episode should start from the beginning next time.
            if (current) {
              clearPlaybackProgress(current.id)
              lastProgressWriteRef.current = { id: '', at: 0 }
            }

            if (next) {
              play(next)
              return
            }

            setPlaying(false)
            setCurrentTime(event.currentTarget.duration || 0)
          }}
          onError={() => {
            if (trackRef.current) {
              reportFailure()
            }
          }}
        />
        <AudioPlayerBar />
      </AudioProgressContext.Provider>
    </AudioPlayerContext.Provider>
  )
}

export function SkipButton({
  seconds,
  direction,
  onClick,
  large = false,
}: {
  seconds: number
  direction: 'back' | 'forward'
  onClick: () => void
  large?: boolean
}) {
  const Icon = direction === 'back' ? RotateCcw : RotateCw

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={direction === 'back' ? `后退 ${seconds} 秒` : `前进 ${seconds} 秒`}
      title={direction === 'back' ? `后退 ${seconds} 秒` : `前进 ${seconds} 秒`}
      className={cn(
        'relative grid place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
        large ? 'size-11' : 'size-9 sm:size-10',
      )}
    >
      <Icon
        className={large ? 'size-7' : 'size-[23px]'}
        strokeWidth={1.7}
        aria-hidden="true"
      />
      <span
        className={cn(
          'pointer-events-none absolute inset-0 grid place-items-center pt-px font-semibold tracking-tight',
          large ? 'text-[9px]' : 'text-[8px] leading-none',
        )}
      >
        {seconds}
      </span>
    </button>
  )
}

function AudioPlayerBar() {
  const { track, playing, loading, sleepUntil, toggle, seek, skip, close } =
    useAudioPlayer()
  const { currentTime, duration, buffered } = useAudioProgress()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetMounted, setSheetMounted] = useState(false)
  const [scrubTime, setScrubTime] = useState<number | null>(null)
  const [sleepNow, setSleepNow] = useState(() => Date.now())
  const scrubbingRef = useRef(false)

  useEffect(() => {
    if (!track) {
      setSheetOpen(false)
      setScrubTime(null)
      scrubbingRef.current = false
    }
  }, [track])

  useEffect(() => {
    if (!sleepUntil) {
      return
    }
    setSleepNow(Date.now())
    const timer = window.setInterval(() => setSleepNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [sleepUntil])

  if (!track) {
    return null
  }

  const total = duration || track.duration || 0
  const shownTime = scrubTime ?? currentTime
  const percent = total > 0 ? Math.min(100, (shownTime / total) * 100) : 0
  const bufferedPercent =
    total > 0 ? Math.min(100, (buffered / total) * 100) : 0
  const sleepMinutesLeft = sleepUntil
    ? Math.max(1, Math.ceil((sleepUntil - sleepNow) / 60_000))
    : null

  const preloadSheet = () => {
    void import('./PlayerSheet')
  }

  const openSheet = () => {
    setSheetMounted(true)
    setSheetOpen(true)
  }

  const commitScrub = () => {
    if (!scrubbingRef.current) {
      return
    }
    scrubbingRef.current = false
    if (scrubTime !== null) {
      seek(scrubTime)
      setScrubTime(null)
    }
  }

  return (
    <>
      {/* Keeps the end of the page above the fixed player. */}
      <div
        className="h-[calc(112px+env(safe-area-inset-bottom))]"
        aria-hidden="true"
      />

      <section
        aria-label="音频播放器"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/65 pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_32px_-24px_rgb(0_0_0/0.35)] backdrop-blur-xl backdrop-saturate-150"
      >
        <div className="relative isolate">
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-border"
            aria-hidden="true"
          />
          {bufferedPercent > 0 ? (
            <div
              className="pointer-events-none absolute top-0 left-0 h-[2px] bg-foreground/15"
              style={{ width: `${bufferedPercent}%` }}
              aria-hidden="true"
            />
          ) : null}
          <div
            className="pointer-events-none absolute top-0 left-0 h-[2px] bg-brand"
            style={{ width: `${percent}%` }}
            aria-hidden="true"
          />
          <input
            type="range"
            min={0}
            max={total || 0}
            step={0.1}
            value={Math.min(shownTime, total || shownTime)}
            onPointerDown={() => {
              scrubbingRef.current = true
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
            onBlur={commitScrub}
            aria-label="播放进度"
            aria-valuetext={`${formatClock(shownTime)} / ${formatClock(total)}`}
            className="player-seek absolute inset-x-0 top-0 z-10 h-4 w-full"
          />

          <div className="mx-auto flex w-full max-w-[980px] items-center gap-3 px-4 pt-5 pb-4 sm:px-6">
            <button
              type="button"
              onClick={openSheet}
              onPointerEnter={preloadSheet}
              onFocus={preloadSheet}
              aria-label="展开播放器"
              title="展开播放器"
              className="flex min-w-0 flex-1 items-center gap-3 rounded-[4px] text-left focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
            >
              <span className="relative size-11 shrink-0 overflow-hidden rounded-[3px] bg-muted">
                {track.cover ? (
                  <img
                    src={track.cover}
                    alt=""
                    className="size-full object-cover"
                    referrerPolicy="no-referrer"
                    decoding="async"
                  />
                ) : null}
              </span>

              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] leading-5 font-medium text-foreground">
                  {track.title}
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
                  <span className="truncate">{track.podcast}</span>
                  <span className="shrink-0 tabular-nums">
                    {formatClock(shownTime)} / {formatClock(total)}
                  </span>
                  {sleepMinutesLeft !== null ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-brand tabular-nums"
                      title={`睡眠定时：${sleepMinutesLeft} 分钟后暂停`}
                    >
                      <Moon className="size-3" aria-hidden="true" />
                      {sleepMinutesLeft}′
                    </span>
                  ) : null}
                </span>
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-1">
              <SkipButton
                seconds={15}
                direction="back"
                onClick={() => skip(-15)}
              />
              <button
                type="button"
                onClick={toggle}
                aria-label={playing ? '暂停' : '播放'}
                title={playing ? '暂停' : '播放'}
                className={cn(
                  'grid size-11 place-items-center rounded-full bg-brand text-brand-foreground transition-[background-color,transform] duration-150 hover:bg-brand/90 active:scale-95',
                  'focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none',
                )}
              >
                {loading ? (
                  <Loader2 className="size-[18px] animate-spin" />
                ) : playing ? (
                  <Pause className="size-[18px] fill-current" />
                ) : (
                  <Play className="ml-0.5 size-[18px] fill-current" />
                )}
              </button>
              <SkipButton
                seconds={30}
                direction="forward"
                onClick={() => skip(30)}
              />
            </div>

            <button
              type="button"
              onClick={close}
              aria-label="关闭播放器"
              title="关闭播放器"
              className="ml-0.5 grid size-9 shrink-0 place-items-center rounded-[4px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
            >
              <X className="size-[18px]" />
            </button>
          </div>
        </div>
      </section>

      {sheetMounted ? (
        <Suspense fallback={null}>
          <LazyPlayerSheet open={sheetOpen} onOpenChange={setSheetOpen} />
        </Suspense>
      ) : null}
    </>
  )
}
