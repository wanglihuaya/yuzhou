import {
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { InputGroup } from '@cloudflare/kumo/components/input-group'
import { toast } from 'sonner'

import { copyText } from '@/lib/browser'
import {
  clockLabel,
  downloadTranscript,
  toTxt,
  type TranscriptSegment,
} from '@/lib/transcript'
import { cn } from '@/lib/utils'

import type { PlaybackTrack } from './AudioPlayer'
import { useTranscripts, type TranscriptJob } from './TranscriptProvider'

/** How far from the bottom the listener can scroll before auto-follow pauses. */
const FOLLOW_THRESHOLD = 72
/**
 * Below this share of the scrollable height the list stays in follow mode no
 * matter where it is scrolled: with only a few lines every position is "near
 * the bottom", so the listener's scroll could never pause following.
 */
const FOLLOW_MIN_OVERFLOW = 0.3

interface TranscriptPanelProps {
  track: PlaybackTrack
  currentTime: number
  playing: boolean
  onSeek: (seconds: number) => void
}

/** Highlighted segment for a playhead via O(log n) binary search. */
function findActiveIndex(
  segments: TranscriptSegment[],
  time: number,
): number {
  const len = segments.length
  if (len === 0 || segments[0].start > time) {
    return -1
  }
  let lo = 0
  let hi = len - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (segments[mid].start <= time) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return lo
}

function Checking({ text }: { text: string }) {
  return (
    <PanelShell>
      <span className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
        <Loader2
          className="size-5 animate-spin"
          strokeWidth={1.6}
          aria-hidden="true"
        />
      </span>
      <p className="text-[13px] text-muted-foreground">{text}</p>
    </PanelShell>
  )
}

function isRunning(job: TranscriptJob | null): boolean {
  return (
    job !== null &&
    (job.phase === 'downloading' ||
      job.phase === 'uploading' ||
      job.phase === 'queued' ||
      job.phase === 'processing')
  )
}

export function TranscriptPanel({
  track,
  currentTime,
  playing,
  onSeek,
}: TranscriptPanelProps) {
  const { jobFor, recordFor, lookupFor, lookup, start } = useTranscripts()
  const job = jobFor(track.id)
  const record = recordFor(track.id)
  const remote = lookupFor(track.id)
  // Ask the server for a shared copy before offering to transcribe anything:
  // if someone already finished this episode, it shows up here instead.
  useEffect(() => {
    if (!record) {
      lookup(track)
    }
  }, [lookup, record, track])

  // Time spent on this episode goes to the service, so confirm before that.
  const [confirming, setConfirming] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  // A tapped line wins over the playhead until playback moves on.
  const [selected, setSelected] = useState<{ index: number; at: number } | null>(
    null,
  )

  const segments = record?.segments ?? null
  const playheadIndex = useMemo(
    () => (segments ? findActiveIndex(segments, currentTime) : -1),
    [segments, currentTime],
  )
  // Tapping an earlier or later line should highlight it straight away, even
  // though the playhead (and therefore the next segment change) is elsewhere.
  useEffect(() => {
    if (!selected || !segments) {
      return
    }
    const tappedStart = segments[selected.index]?.start ?? Infinity
    if (currentTime >= tappedStart) {
      setSelected(null)
    }
  }, [currentTime, selected, segments])

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus()
    } else {
      setSearchQuery('')
    }
  }, [searchOpen])

  const activeIndex =
    selected &&
    segments &&
    segments[selected.index] &&
    currentTime < segments[selected.index].start
      ? selected.index
      : playheadIndex
  const activeStart = segments?.[activeIndex]?.start

  function handleDownload(format: 'srt' | 'txt') {
    if (!record) {
      return
    }
    downloadTranscript(record, format, track.filename || track.title)
      .then(() => toast.success(`已导出 ${format.toUpperCase()} 文字稿`))
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : '导出失败')
      })
  }

  function handleCopyAll() {
    if (!record) {
      return
    }
    void copyText(toTxt(record.segments)).then((copied) => {
      if (copied) {
        toast.success('已复制文字稿全文')
      } else {
        toast.error('复制失败，请稍后重试')
      }
    })
  }

  if (segments) {
    const trimmedSearch = searchQuery.trim()
    return (
      <div className="flex min-h-0 flex-1 flex-col pt-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-heading text-[16px] font-bold tracking-[-0.01em] text-foreground">
            转译
          </h3>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label={searchOpen ? '关闭搜索' : '搜索文字稿'}
              aria-pressed={searchOpen}
              title={searchOpen ? '关闭搜索' : '搜索文字稿'}
              className={cn(
                'inline-flex items-center gap-1 rounded-[3px] px-2 py-1 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
                searchOpen
                  ? 'bg-brand-muted text-brand'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Search className="size-3" strokeWidth={2} aria-hidden="true" />
              搜索
            </button>
            <button
              type="button"
              onClick={handleCopyAll}
              aria-label="复制文字稿全文"
              title="复制文字稿全文"
              className="inline-flex items-center gap-1 rounded-[3px] px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
            >
              <Copy className="size-3" strokeWidth={2} aria-hidden="true" />
              复制
            </button>
            <DownloadButton label="SRT" onClick={() => handleDownload('srt')} />
            <DownloadButton label="TXT" onClick={() => handleDownload('txt')} />
          </div>
        </div>

        {searchOpen ? (
          <InputGroup size="sm" className="mt-2">
            <InputGroup.Addon align="start">
              <Search className="size-3.5" aria-hidden="true" />
            </InputGroup.Addon>
            <InputGroup.Input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setSearchOpen(false)
                }
              }}
              placeholder="搜索文字稿内容或说话人…"
              aria-label="搜索文字稿内容"
              className="text-[12px]"
            />
            {trimmedSearch ? (
              <InputGroup.Addon align="end">
                <InputGroup.Button
                  variant="ghost"
                  onClick={() => setSearchQuery('')}
                  aria-label="清空搜索"
                >
                  <X className="size-3" />
                </InputGroup.Button>
              </InputGroup.Addon>
            ) : null}
          </InputGroup>
        ) : null}

        <SegmentList
          key={track.id}
          segments={segments}
          activeIndex={activeIndex}
          anchorStart={activeStart}
          playing={playing}
          searchQuery={trimmedSearch}
          onSeek={(seconds, index) => {
            setSelected({ index, at: seconds })
            onSeek(seconds)
          }}
        />
      </div>
    )
  }

  if (!job && (!remote || remote.phase === 'checking')) {
    return <Checking text="正在查找已有的文字稿…" />
  }

  if (!job && remote?.phase === 'failed' && !remote.error) {
    // The server copy could not be checked; local transcription still works.
    return <Checking text="暂时连不上文字稿服务…" />
  }

  if (job?.phase === 'failed') {
    return (
      <PanelShell>
        <p className="text-[14px] font-medium text-foreground">转译没有完成</p>
        <p className="mx-auto mt-1 max-w-[260px] text-[12px] leading-5 text-muted-foreground">
          {job.error ?? '请稍后重试。'}
        </p>
        <button
          type="button"
          onClick={() => start(track)}
          className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-[12px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          重试
        </button>
      </PanelShell>
    )
  }

  if (isRunning(job) && job) {
    return (
      <PanelShell>
        <span className="grid size-12 place-items-center rounded-full bg-brand-muted text-brand">
          <Loader2
            className="size-6 animate-spin"
            strokeWidth={1.6}
            aria-hidden="true"
          />
        </span>
        <p className="text-[14px] font-medium text-foreground">
          {job.stage || '处理中'}
        </p>
        <p className="mt-1 text-[12px] text-muted-foreground tabular-nums">
          {job.progress === null ? '请稍候' : `${Math.round(job.progress)}%`}
        </p>
        <div
          className="mt-3 h-1 w-40 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={job.progress ?? undefined}
          aria-label="转译进度"
        >
          <div
            className={cn(
              'h-full rounded-full bg-brand transition-[width] duration-500',
              job.progress === null && 'w-1/3 animate-pulse',
            )}
            style={
              job.progress === null ? undefined : { width: `${job.progress}%` }
            }
          />
        </div>
        <p className="mx-auto mt-3 max-w-[260px] text-[11px] leading-5 text-muted-foreground">
          {job.stage === '服务器转译'
            ? '服务器正在自己下载并转译这一集；关掉页面也没关系，完成后会保存在服务器上，下次打开直接出现。'
            : '可以先关掉这里继续听；下载和上传不会因为关掉抽屉而中断。'}
        </p>
      </PanelShell>
    )
  }

  return (
    <PanelShell>
      <span className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
        <Sparkles className="size-6" strokeWidth={1.6} aria-hidden="true" />
      </span>
      <p className="text-[14px] font-medium text-foreground">转成文字稿</p>
      <p className="mx-auto mt-1 max-w-[250px] text-[12px] leading-5 text-muted-foreground">
        生成带说话人的文字稿，点任意一段即可跳到对应位置。转译结果会保存在服务器上，有人转过的单集，之后所有人都不用再转。
      </p>

      {confirming ? (
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setConfirming(false)
              start(track)
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-[12px] font-semibold text-brand-foreground transition-colors hover:bg-brand/90 focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
          >
            确认转译
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="rounded-full px-3 py-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
          >
            取消
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-[12px] font-semibold text-brand-foreground transition-colors hover:bg-brand/90 focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
        >
          <Sparkles className="size-3.5" aria-hidden="true" />
          开始转译
        </button>
      )}
    </PanelShell>
  )
}

export default TranscriptPanel

function PanelShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-1">
      <h3 className="font-heading text-[16px] font-bold tracking-[-0.01em] text-foreground">
        转译
      </h3>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-2 pb-4 text-center">
        {children}
      </div>
    </div>
  )
}

function DownloadButton({
  label,
  onClick,
}: {
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`导出 ${label} 文字稿`}
      title={`导出 ${label} 文字稿`}
      className="inline-flex items-center gap-1 rounded-[3px] px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
    >
      <Download className="size-3" strokeWidth={2} aria-hidden="true" />
      {label}
    </button>
  )
}

const SegmentList = memo(function SegmentList({
  segments,
  activeIndex,
  anchorStart,
  playing: _playing,
  searchQuery,
  onSeek,
}: {
  segments: TranscriptSegment[]
  activeIndex: number
  /** Start time of the line to scroll to; changes when the line changes. */
  anchorStart: number | undefined
  playing: boolean
  searchQuery: string
  onSeek: (seconds: number, index: number) => void
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([])
  // Auto-follow pauses while the listener browses, and resumes at the bottom.
  const [following, setFollowing] = useState(true)
  const activeIndexRef = useRef(activeIndex)
  activeIndexRef.current = activeIndex
  // A programmatic scroll fires `onScroll` too; without this it would be
  // mistaken for the listener scrolling to the bottom and switch follow on.
  const programmaticScrollRef = useRef(false)
  const settledRef = useRef<number | null>(null)
  // Real input (a wheel turn, a touch, a drag) means the listener is browsing.
  const engagedRef = useRef(false)

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase()
    if (!q) {
      return null
    }
    return segments
      .map((segment, index) => ({ segment, index }))
      .filter(
        ({ segment }) =>
          segment.text.toLowerCase().includes(q) ||
          segment.speaker.toLowerCase().includes(q),
      )
  }, [segments, searchQuery])

  function scrollTo(behavior: ScrollBehavior) {
    const container = scrollRef.current
    const row = rowRefs.current[activeIndexRef.current]
    if (!container || !row) {
      return
    }
    // Scroll the container only; offset deltas keep the page from moving.
    const top =
      row.offsetTop -
      container.offsetTop -
      container.clientHeight / 2 +
      row.offsetHeight / 2
    programmaticScrollRef.current = true
    if (settledRef.current !== null) {
      window.clearTimeout(settledRef.current)
    }
    settledRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = false
    }, 900)
    container.scrollTo({ top: Math.max(0, top), behavior })
  }

  useEffect(() => {
    return () => {
      if (settledRef.current !== null) {
        window.clearTimeout(settledRef.current)
      }
    }
  }, [])

  // Opening the panel starts at the current line (or the top, near the start).
  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (activeIndexRef.current > 0) {
        scrollTo('instant')
      }
    })
    return () => window.cancelAnimationFrame(frame)
    // Only on mount; later moves are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Follow the playhead (or the tapped line): one scroll per line change is
  // cheap and smooth.
  useEffect(() => {
    if (
      filtered !== null ||
      anchorStart === undefined ||
      !following ||
      activeIndex < 0
    ) {
      return
    }
    scrollTo('smooth')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, anchorStart, following, filtered])

  function handleScroll() {
    if (!engagedRef.current || programmaticScrollRef.current) {
      return
    }
    const container = scrollRef.current
    if (!container) {
      return
    }
    const overflow = container.scrollHeight - container.clientHeight
    const nearBottom =
      overflow <= 0 ||
      overflow < container.clientHeight * FOLLOW_MIN_OVERFLOW ||
      overflow - container.scrollTop < FOLLOW_THRESHOLD
    if (nearBottom !== following) {
      setFollowing(nearBottom)
      if (nearBottom) {
        scrollTo('smooth')
      }
    }
  }

  const listItems =
    filtered ?? segments.map((segment, index) => ({ segment, index }))

  return (
    <div className="relative mt-1 min-h-0 flex-1">
      {filtered !== null ? (
        <p className="pt-1 text-[11px] text-muted-foreground tabular-nums">
          {filtered.length > 0
            ? `找到 ${filtered.length} 处匹配`
            : '没有找到匹配内容'}
        </p>
      ) : null}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onPointerDown={() => {
          engagedRef.current = true
        }}
        onWheel={() => {
          engagedRef.current = true
        }}
        onTouchMove={() => {
          engagedRef.current = true
        }}
        className={cn(
          'transcript-scroll absolute inset-0 overflow-y-auto overscroll-contain pt-6 pb-[40%]',
          filtered !== null && 'top-6 pt-2',
        )}
        role="list"
        aria-label="文字稿"
      >
        {listItems.map(({ segment, index }) => {
          const active = index === activeIndex
          const spoken = activeIndex >= 0 && index < activeIndex
          const upcoming = activeIndex >= 0 && index > activeIndex
          const showSpeaker =
            segment.speaker !== '' &&
            (filtered !== null ||
              segment.speaker !== (segments[index - 1]?.speaker ?? ''))

          return (
            <button
              key={`${segment.start}-${index}`}
              ref={(node) => {
                if (filtered === null) {
                  rowRefs.current[index] = node
                }
              }}
              type="button"
              role="listitem"
              onClick={() => onSeek(Math.max(0, segment.start), index)}
              data-active={active ? 'true' : 'false'}
              title={`从 ${clockLabel(segment.start)} 开始播放`}
              className={cn(
                'transcript-line group block w-full origin-left px-1 py-2 text-left focus-visible:outline-none',
                filtered !== null
                  ? 'opacity-90'
                  : active
                    ? 'is-active'
                    : 'is-idle',
                filtered === null && !active && upcoming && 'is-upcoming',
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                {segment.speaker && showSpeaker ? (
                  <span className="transcript-speaker mb-0.5 block font-medium text-brand/80">
                    {segment.speaker}
                  </span>
                ) : (
                  <span />
                )}
                <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-60">
                  {clockLabel(segment.start)}
                </span>
              </span>
              <span
                className={cn(
                  'block leading-[1.8]',
                  active
                    ? 'text-brand'
                    : spoken
                      ? 'text-foreground/80'
                      : 'text-foreground/60',
                )}
              >
                {segment.text}
              </span>
            </button>
          )
        })}
      </div>

      {!following && activeIndex >= 0 && filtered === null ? (
        <button
          type="button"
          onClick={() => {
            setFollowing(true)
            scrollTo('smooth')
          }}
          className="absolute right-1 bottom-2 rounded-full border border-border bg-background/95 px-3 py-1.5 text-[11px] font-medium text-foreground shadow-[0_8px_20px_-12px_rgb(0_0_0/0.45)] backdrop-blur transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
        >
          回到当前
        </button>
      ) : null}

      <p className="sr-only">
        共 {segments.length} 段，播放到{' '}
        {clockLabel(currentSegmentStart(segments, activeIndex))}
      </p>
    </div>
  )
})

function currentSegmentStart(
  segments: TranscriptSegment[],
  index: number,
): number {
  return index >= 0 && index < segments.length ? segments[index].start : 0
}
