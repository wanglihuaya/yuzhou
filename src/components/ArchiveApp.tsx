import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  Link2,
  Loader2,
  Pause,
  Play,
  Search,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { useAudioPlayer } from '@/components/AudioPlayer'
import { Cover } from '@/components/Cover'
import { EarsOnMeCategories } from '@/components/EarsOnMeCategories'
import { HotList } from '@/components/HotList'
import { useLibrary } from '@/components/LibraryProvider'
import { TransferPanel } from '@/components/archive/TransferPanel'
import {
  isPaid,
  playbackTrack,
  recentlyResolved,
  type BatchState,
} from '@/components/archive/helpers'
import type { WeChatHintState } from '@/components/archive/WeChatDialogs'
import { InputGroup } from '@cloudflare/kumo/components/input-group'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  copyText,
  downloadFromCdn,
  registerServiceWorker,
  sleep,
} from '@/lib/browser'
import { cn } from '@/lib/utils'
import {
  WECHAT_BLOCKED_EVENT,
  absoluteHref,
  isWeChatBrowser,
  signalWeChatDownloadBlocked,
  type WeChatBlockedDetail,
} from '@/lib/wechat'
import {
  audioFilename,
  coverFilename,
  downloadHref,
  getCachedResolve,
  parseXiaoyuzhouInput,
  prefetchXiaoyuzhou,
  resolveXiaoyuzhouCached,
  resolvedDataRouteTarget,
  xiaoyuzhouRouteTarget,
  type Episode,
  type ResolvedData,
} from '@/lib/xiaoyuzhou'

const LazyEpisodeView = lazy(() => import('./archive/EpisodeView'))
const LazyPodcastView = lazy(() => import('./archive/PodcastView'))
const LazyWeChatNotice = lazy(() =>
  import('./archive/WeChatDialogs').then((mod) => ({
    default: mod.WeChatNotice,
  })),
)
const LazyWeChatDownloadDialog = lazy(() =>
  import('./archive/WeChatDialogs').then((mod) => ({
    default: mod.WeChatDownloadDialog,
  })),
)

const BASE_TITLE = '宇宙备份 · 小宇宙音频播放与下载'

type Status = 'idle' | 'loading' | 'ready' | 'error'

interface ArchiveAppProps {
  mode?: 'home' | 'detail'
  detailKind?: 'episode' | 'podcast'
  urlParam?: string
  onUrlChange?: (url: string) => void
}

function preloadResultView(raw: string): void {
  const parsed = parseXiaoyuzhouInput(raw)
  if (!parsed || parsed.kind === 'episode' || parsed.kind === 'id') {
    void import('./archive/EpisodeView')
  }
  if (!parsed || parsed.kind === 'podcast' || parsed.kind === 'id') {
    void import('./archive/PodcastView')
  }
}

export function ArchiveApp({
  mode = 'home',
  detailKind,
  urlParam,
  onUrlChange,
}: ArchiveAppProps) {
  const navigate = useNavigate()
  const { history, addHistory } = useLibrary()
  const isDetail = mode === 'detail'
  const [input, setInput] = useState(urlParam ?? '')
  const [status, setStatus] = useState<Status>(() =>
    isDetail && urlParam ? 'loading' : 'idle',
  )
  const [result, setResult] = useState<ResolvedData | null>(null)
  const [error, setError] = useState('')
  const [batch, setBatch] = useState<BatchState>(null)
  const [inWeChat, setInWeChat] = useState(false)
  const [wechatHint, setWechatHint] = useState<WeChatHintState>({
    open: false,
  })
  const [showStickyBar, setShowStickyBar] = useState(false)
  const [identityEl, setIdentityEl] = useState<HTMLHeadingElement | null>(null)

  const requestSeq = useRef(0)
  const lastResolved = useRef<string | null>(null)
  const batchCancelRef = useRef(false)
  const resultRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setInWeChat(isWeChatBrowser())
    registerServiceWorker()
  }, [])

  useEffect(() => {
    const onBlocked = (event: Event) => {
      const detail = (event as CustomEvent<WeChatBlockedDetail>).detail
      setWechatHint({ open: true, href: detail?.href })
    }

    window.addEventListener(WECHAT_BLOCKED_EVENT, onBlocked)
    return () => {
      window.removeEventListener(WECHAT_BLOCKED_EVENT, onBlocked)
    }
  }, [])

  // Press `/` outside text fields to focus the link input on the homepage.
  useEffect(() => {
    if (isDetail) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== '/' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      inputRef.current?.focus()
      inputRef.current?.select()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isDetail])

  // Show a compact sticky header once the cover and title have scrolled under
  // the fixed header, using IntersectionObserver to avoid layout reads on scroll.
  useEffect(() => {
    if (status !== 'ready' || !result || !identityEl) {
      setShowStickyBar(false)
      return
    }

    const headerBottom = Math.round(
      document.querySelector('header')?.getBoundingClientRect().bottom ?? 60,
    )

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) {
          return
        }
        setShowStickyBar(
          !entry.isIntersecting && entry.boundingClientRect.bottom <= headerBottom + 4,
        )
      },
      {
        rootMargin: `-${headerBottom}px 0px 0px 0px`,
        threshold: 0,
      },
    )

    observer.observe(identityEl)
    return () => observer.disconnect()
  }, [status, result, identityEl])

  useEffect(() => {
    if (!result) {
      document.title = BASE_TITLE
      return
    }

    document.title =
      result.kind === 'episode'
        ? `${result.episode.title} · ${result.episode.podcast.title} · 宇宙备份`
        : `${result.podcast.title} · 宇宙备份`
  }, [result])

  const runResolve = useCallback(
    async (
      raw: string,
      options?: { redirectIfHome?: boolean; replace?: boolean },
    ) => {
      const seq = requestSeq.current + 1
      requestSeq.current = seq

      const cached = getCachedResolve(raw)
      if (cached && cached.ok) {
        preloadResultView(raw)
        addHistory(recentlyResolved(cached.data))
        if (!isDetail && options?.redirectIfHome !== false) {
          void navigate({
            ...resolvedDataRouteTarget(cached.data),
            replace: options?.replace,
          })
          return
        }
        setError('')
        setResult(cached.data)
        setStatus('ready')
        return
      }

      preloadResultView(raw)
      setStatus('loading')
      setError('')
      setResult(null)

      try {
        const response = await resolveXiaoyuzhouCached(raw)
        if (requestSeq.current !== seq) {
          return
        }

        if (!response.ok) {
          setError(response.error)
          setStatus('error')
          return
        }

        addHistory(recentlyResolved(response.data))
        if (!isDetail && options?.redirectIfHome !== false) {
          void navigate({
            ...resolvedDataRouteTarget(response.data),
            replace: options?.replace,
          })
          return
        }

        setResult(response.data)
        setStatus('ready')
      } catch {
        if (requestSeq.current !== seq) {
          return
        }
        setError('网络请求失败，请稍后重试。')
        setStatus('error')
      }
    },
    [addHistory, isDetail, navigate],
  )

  useEffect(() => {
    if (!urlParam) {
      const wasShowingResult =
        lastResolved.current !== null || requestSeq.current > 0
      lastResolved.current = null
      requestSeq.current += 1
      batchCancelRef.current = true
      setInput('')
      setResult(null)
      setError('')
      setStatus('idle')
      setBatch(null)
      if (wasShowingResult) {
        window.scrollTo({ top: 0, behavior: 'auto' })
      }
      return
    }

    if (lastResolved.current === urlParam) {
      return
    }
    lastResolved.current = urlParam
    setInput(urlParam)
    void runResolve(urlParam, { redirectIfHome: !isDetail, replace: true })
  }, [urlParam, isDetail, runResolve])

  function resolveAndTrack(raw: string) {
    const value = raw.trim()
    if (!value) {
      return
    }

    setInput(value)
    const directTarget = xiaoyuzhouRouteTarget(value)
    if (directTarget) {
      preloadResultView(value)
      prefetchXiaoyuzhou(value)
      void navigate(directTarget)
      return
    }

    if (isDetail) {
      if (value === urlParam) {
        lastResolved.current = value
        void runResolve(value, { redirectIfHome: false })
      } else {
        onUrlChange?.(value)
      }
      return
    }

    lastResolved.current = value
    void runResolve(value, { redirectIfHome: true })
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!input.trim()) {
      inputRef.current?.focus()
      return
    }
    resolveAndTrack(input)
  }

  function clearInput() {
    setInput('')
    setError('')
    if (status === 'error') {
      setStatus('idle')
    }
    if (urlParam) {
      lastResolved.current = null
      onUrlChange?.('')
    }
    inputRef.current?.focus()
  }

  async function copyPageLink(): Promise<boolean> {
    if (typeof window === 'undefined') {
      return false
    }
    const copied = await copyText(window.location.href)
    if (copied) {
      toast.success('本页链接已复制', {
        description: '打开系统浏览器，粘贴访问后即可下载。',
      })
    } else {
      toast.error('复制失败，请长按地址栏手动复制')
    }
    return copied
  }

  async function copyDownloadLink(href: string): Promise<boolean> {
    const copied = await copyText(absoluteHref(href))
    if (copied) {
      toast.success('下载地址已复制', {
        description: '粘贴到系统浏览器打开即可保存文件。',
      })
    } else {
      toast.error('复制失败，请稍后重试')
    }
    return copied
  }

  async function runAudioBatch(episodes: Episode[], title: string) {
    if (isWeChatBrowser()) {
      signalWeChatDownloadBlocked()
      return
    }

    const downloadable = episodes.filter(
      (episode) =>
        episode.audioUrl && !isPaid(episode) && episode.payType === 'FREE',
    )

    if (downloadable.length === 0) {
      toast.error('这批内容里没有可公开下载的音频。')
      return
    }

    batchCancelRef.current = false
    let completed = 0
    try {
      for (let index = 0; index < downloadable.length; index += 1) {
        if (batchCancelRef.current) {
          break
        }
        setBatch({
          kind: 'audio',
          current: index + 1,
          total: downloadable.length,
        })
        const episode = downloadable[index]
        const filename = audioFilename(episode)
        await downloadFromCdn(
          episode.audioUrl,
          filename,
          downloadHref(episode.audioUrl, filename),
          { useFilePicker: false },
        )
        completed += 1
        if (index < downloadable.length - 1 && !batchCancelRef.current) {
          await sleep(800)
        }
      }
      if (batchCancelRef.current) {
        toast('已取消批量下载', {
          description: `已触发 ${completed} 个音频下载。`,
        })
      } else {
        toast.success(`已下载 ${downloadable.length} 个音频`, {
          description: `${title} · 文件已保存到下载目录。`,
        })
      }
    } finally {
      setBatch(null)
    }
  }

  async function runCoverBatch(episodes: Episode[], title: string) {
    if (isWeChatBrowser()) {
      signalWeChatDownloadBlocked()
      return
    }

    const downloadable = episodes.filter((episode) => episode.imageUrl)

    if (downloadable.length === 0) {
      toast.error('没有找到可下载的封面。')
      return
    }

    batchCancelRef.current = false
    let completed = 0
    try {
      for (let index = 0; index < downloadable.length; index += 1) {
        if (batchCancelRef.current) {
          break
        }
        setBatch({
          kind: 'cover',
          current: index + 1,
          total: downloadable.length,
        })
        const episode = downloadable[index]
        const filename = coverFilename(episode.title, episode.imageExt)
        await downloadFromCdn(
          episode.imageUrl,
          filename,
          downloadHref(episode.imageUrl, filename),
          { useFilePicker: false },
        )
        completed += 1
        if (index < downloadable.length - 1 && !batchCancelRef.current) {
          await sleep(800)
        }
      }
      if (batchCancelRef.current) {
        toast('已取消批量下载', {
          description: `已触发 ${completed} 个封面下载。`,
        })
      } else {
        toast.success(`已下载 ${downloadable.length} 个封面`, {
          description: `${title} · 文件已保存到下载目录。`,
        })
      }
    } finally {
      setBatch(null)
    }
  }

  const stickyEpisode =
    status === 'ready' &&
    result?.kind === 'episode' &&
    !isPaid(result.episode) &&
    result.episode.audioUrl
      ? result.episode
      : undefined

  return (
    <main className="relative w-full pb-[max(3rem,env(safe-area-inset-bottom))]">
      <div className="paper-band" aria-hidden="true" />

      {inWeChat ? (
        <Suspense fallback={null}>
          <LazyWeChatNotice onCopy={copyPageLink} />
        </Suspense>
      ) : null}

      {status === 'ready' && result ? (
        <StickyMediaBar
          visible={showStickyBar}
          title={
            result.kind === 'episode'
              ? result.episode.title
              : result.podcast.title
          }
          subtitle={
            result.kind === 'episode'
              ? result.episode.podcast.title
              : result.podcast.author || '播客'
          }
          image={
            result.kind === 'episode'
              ? result.episode.thumbnailUrl || result.episode.imageUrl
              : result.podcast.thumbnailUrl || result.podcast.imageUrl
          }
          playableEpisode={stickyEpisode}
        />
      ) : null}

      <div
        className={cn(
          'relative mx-auto w-full max-w-[980px] px-5 sm:px-6',
          isDetail ? 'pt-5 sm:pt-7' : 'pt-8 sm:pt-10',
        )}
      >
        {isDetail ? (
          <div className="mx-auto flex max-w-[640px] items-center justify-between gap-3">
            <Link
              to="/"
              search={{ url: undefined }}
              className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-border bg-card px-2.5 text-[12px] font-medium text-muted-foreground no-underline transition-colors hover:border-input hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              返回首页
            </Link>
            <span className="text-[11px] tracking-[0.14em] text-muted-foreground/70 uppercase">
              {(result?.kind ?? detailKind) === 'episode'
                ? '单集详情'
                : '播客详情'}
            </span>
          </div>
        ) : (
          <section className="animate-rise">
            <div className="mx-auto max-w-[640px] text-center">
              <p className="inline-flex items-center gap-1.5 text-[12px] font-medium text-brand">
                <span className="size-1.5 rounded-full bg-brand" />
                小宇宙 · 公开页面解析 · 无需登录
              </p>

              <h1 className="mt-3 font-heading text-[30px] leading-[1.3] font-bold tracking-[-0.02em] text-balance text-foreground sm:text-[40px] sm:leading-[1.25]">
                <span className="block">把喜欢的声音，</span>
                <span className="block">留在自己手里。</span>
              </h1>

              <p className="mx-auto mt-4 max-w-[520px] text-[14px] leading-7 text-muted-foreground sm:text-[15px]">
                粘贴小宇宙的单集或播客链接，即可在线试听，也能解析音频、原图封面与节目简介。
                想听的可以先加入待播，需要留存时直接下载，文件由浏览器保存，文件名已经替你整理好。
              </p>
            </div>

            <form onSubmit={handleSubmit} className="mx-auto mt-8 max-w-[600px]">
              <InputGroup size="lg" className="shadow-xs">
                <InputGroup.Addon align="start">
                  <Link2 className="size-4" aria-hidden="true" />
                </InputGroup.Addon>
                <InputGroup.Input
                  ref={inputRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData('text').trim()
                    if (!pasted) {
                      return
                    }
                    const el = event.currentTarget
                    const isEmptyOrAllSelected =
                      !input.trim() ||
                      (el.selectionStart === 0 &&
                        el.selectionEnd === el.value.length)
                    if (isEmptyOrAllSelected && parseXiaoyuzhouInput(pasted)) {
                      event.preventDefault()
                      resolveAndTrack(pasted)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && input) {
                      event.preventDefault()
                      clearInput()
                    }
                  }}
                  placeholder="粘贴单集 / 播客链接，或 24 位 ID"
                  aria-label="小宇宙链接"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="url"
                  className="text-[14.5px] md:text-[14.5px]"
                />
                {input ? (
                  <InputGroup.Addon align="end">
                    <InputGroup.Button
                      variant="ghost"
                      shape="square"
                      onClick={clearInput}
                      aria-label="清空输入"
                      tooltip="清空输入"
                    >
                      <X className="size-4" />
                    </InputGroup.Button>
                  </InputGroup.Addon>
                ) : null}
                <InputGroup.Button
                  type="submit"
                  variant="primary"
                  loading={status === 'loading'}
                  className="px-4 font-medium sm:px-5"
                >
                  {status === 'loading' ? (
                    '解析中'
                  ) : (
                    <>
                      <Search className="size-4" />
                      <span className="sm:hidden">解析</span>
                      <span className="hidden sm:inline">解析链接</span>
                    </>
                  )}
                </InputGroup.Button>
              </InputGroup>
            </form>

            {history.length > 0 ? (
              <div className="mx-auto mt-7 flex max-w-[640px] flex-wrap items-center justify-center gap-2">
                <span className="text-[11px] text-muted-foreground">最近</span>
                {history.slice(0, 6).map((item) => (
                  <button
                    key={item.url}
                    type="button"
                    onPointerDown={() => prefetchXiaoyuzhou(item.url)}
                    onClick={() => resolveAndTrack(item.url)}
                    className="flex max-w-full items-center gap-2 rounded-[4px] border border-border bg-card py-1 pr-2.5 pl-1 text-[12px] text-muted-foreground transition-colors hover:border-input hover:text-foreground"
                  >
                    <Cover
                      src={item.image}
                      alt=""
                      className="size-6 rounded-[3px]"
                    />
                    <span className="max-w-44 truncate">{item.title}</span>
                    <span className="hidden text-muted-foreground/60 sm:inline">
                      {item.kind === 'episode' ? '单集' : '播客'}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        )}

        <div ref={resultRef} className="scroll-mt-24">
          {status === 'loading' ? <LoadingPanel /> : null}

          {status === 'error' ? (
            <div
              role="alert"
              className="mx-auto mt-10 max-w-[640px] animate-rise rounded-[6px] border border-destructive/20 bg-destructive/[0.035] p-5 sm:p-6"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" />
                <div className="min-w-0 flex-1">
                  <h2 className="text-[14px] font-semibold">没能解析这个链接</h2>
                  <p className="mt-1 text-[13px] leading-6 text-muted-foreground">
                    {error}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      onClick={() =>
                        void runResolve(input, { redirectIfHome: !isDetail })
                      }
                      className="h-9 rounded-[4px] px-3.5 text-[13px]"
                    >
                      重试
                    </Button>
                    {isDetail ? (
                      <Button asChild variant="outline" className="h-9 px-3.5 text-[13px]">
                        <Link to="/" search={{ url: undefined }}>
                          返回首页
                        </Link>
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {isDetail && status === 'ready' && result ? (
            <div className="mt-8 animate-rise sm:mt-10">
              <Suspense fallback={<LoadingPanel />}>
                {result.kind === 'episode' ? (
                  <LazyEpisodeView
                    episode={result.episode}
                    comments={result.comments}
                    identityRef={setIdentityEl}
                  />
                ) : (
                  <LazyPodcastView
                    podcast={result.podcast}
                    episodes={result.episodes}
                    hasMore={result.hasMore}
                    batch={batch}
                    identityRef={setIdentityEl}
                    onDownloadAllAudio={() =>
                      void runAudioBatch(result.episodes, result.podcast.title)
                    }
                    onDownloadAllCovers={() =>
                      void runCoverBatch(result.episodes, result.podcast.title)
                    }
                    onCancelBatch={() => {
                      batchCancelRef.current = true
                    }}
                  />
                )}
              </Suspense>
            </div>
          ) : null}
        </div>

        {!isDetail && status !== 'loading' ? (
          <>
            <HotList onOpen={(url) => resolveAndTrack(url)} />
            <div className="hairline-fade mx-auto mt-12 max-w-[920px]" />
            <EarsOnMeCategories onOpen={(url) => resolveAndTrack(url)} />
          </>
        ) : null}

        {wechatHint.open ? (
          <Suspense fallback={null}>
            <LazyWeChatDownloadDialog
              state={wechatHint}
              onOpenChange={(open) =>
                setWechatHint((previous) => ({ ...previous, open }))
              }
              onCopyPage={copyPageLink}
              onCopyDownload={copyDownloadLink}
            />
          </Suspense>
        ) : null}

        <TransferPanel />
      </div>
    </main>
  )
}

function StickyMediaBar({
  visible,
  title,
  subtitle,
  image,
  playableEpisode,
}: {
  visible: boolean
  title: string
  subtitle: string
  image: string
  playableEpisode?: Episode
}) {
  const player = useAudioPlayer()
  const current = playableEpisode ? player.isCurrent(playableEpisode.eid) : false
  const isPlaying = current && player.playing

  return (
    <div
      aria-hidden={!visible}
      className={cn(
        'fixed inset-x-0 z-40 border-b border-border bg-background/65 backdrop-blur-xl backdrop-saturate-150 transition-[opacity,transform] duration-200 ease-out',
        // The header is 57px tall, 61px from `sm` up, plus the iOS safe area.
        'top-[calc(57px+env(safe-area-inset-top,0px))] sm:top-[calc(61px+env(safe-area-inset-top,0px))]',
        visible
          ? 'translate-y-0 opacity-100'
          : 'pointer-events-none -translate-y-1.5 opacity-0',
      )}
    >
      <div className="mx-auto flex w-full max-w-[980px] items-center gap-3 px-5 py-2 sm:px-6">
        <button
          type="button"
          tabIndex={visible ? 0 : -1}
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          title="回到顶部"
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none"
        >
          <Cover
            src={image}
            alt=""
            className="size-10 shrink-0 rounded-[4px]"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] leading-5 font-medium text-foreground">
              {title}
            </p>
            <p className="truncate text-[11px] leading-4 text-muted-foreground">
              {subtitle}
            </p>
          </div>
        </button>

        {playableEpisode ? (
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={() =>
              current
                ? player.toggle()
                : player.play(playbackTrack(playableEpisode))
            }
            aria-label={isPlaying ? '暂停' : '播放'}
            title={isPlaying ? '暂停' : '播放'}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-brand text-brand-foreground transition-colors hover:bg-brand/90 focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
          >
            {current && player.loading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="size-3.5 fill-current" />
            ) : (
              <Play className="ml-0.5 size-3.5 fill-current" />
            )}
          </button>
        ) : null}
      </div>
    </div>
  )
}

function LoadingPanel() {
  return (
    <div className="mx-auto mt-12 max-w-[640px] animate-rise sm:mt-14">
      <div className="flex flex-col items-center">
        <Skeleton className="aspect-square w-[132px] rounded-[6px] sm:w-[148px]" />
        <Skeleton className="mt-5 h-3 w-24 rounded-[2px]" />
        <Skeleton className="mt-4 h-5 w-4/5 rounded-[2px]" />
        <Skeleton className="mt-2 h-5 w-3/5 rounded-[2px]" />
        <Skeleton className="mt-4 h-3 w-1/2 rounded-[2px]" />
        <div className="mt-6 flex gap-2">
          <Skeleton className="h-10 w-24 rounded-[4px]" />
          <Skeleton className="h-10 w-24 rounded-[4px]" />
        </div>
      </div>
      <div className="mt-10 space-y-3 border-t border-border pt-6">
        <Skeleton className="h-3.5 w-full rounded-[2px]" />
        <Skeleton className="h-3.5 w-[92%] rounded-[2px]" />
        <Skeleton className="h-3.5 w-[78%] rounded-[2px]" />
      </div>
      <p className="mt-6 inline-flex w-full items-center justify-center gap-2 text-[12px] text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        正在读取小宇宙公开页面并整理下载信息…
      </p>
    </div>
  )
}
