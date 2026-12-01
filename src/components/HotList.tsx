import { useEffect, useMemo, useRef, useState } from 'react'
import { InputGroup } from '@cloudflare/kumo/components/input-group'
import { Pagination } from '@cloudflare/kumo/components/pagination'
import { Tabs as KumoTabs } from '@cloudflare/kumo/components/tabs'
import { ExternalLink, Flame, Search, X } from 'lucide-react'

import { Cover } from '@/components/Cover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatCount, formatDuration } from '@/lib/format'
import {
  getRankChartCached,
  peekRankChartCache,
  type RankChartResult,
} from '@/lib/hot'
import { cn } from '@/lib/utils'
import { prefetchXiaoyuzhou } from '@/lib/xiaoyuzhou'
import {
  XYZRANK_CHARTS,
  XYZRANK_CHART_ORDER,
  type EpisodeSummary,
  type PodcastSummary,
  type XyzrankChartKind,
} from '@/lib/xyzrank'

const PAGE_SIZE = 20

interface ChartPageState {
  status: 'loading' | 'ready' | 'error'
  total: number
  items: Array<EpisodeSummary | PodcastSummary>
}

const PAGINATION_LABELS = {
  navigation: '榜单分页导航',
  previousPage: '上一页',
  nextPage: '下一页',
}

/**
 * Complete 4-tab 中文播客榜 (xyzrank.com) browser with Kumo Pagination:
 * 热门节目 / 热门播客 / 新锐节目 / 新锐播客.
 */
export function HotList({ onOpen }: { onOpen: (url: string) => void }) {
  const [activeKind, setActiveKind] = useState<XyzrankChartKind>('hot-episodes')
  const [pages, setPages] = useState<Record<XyzrankChartKind, number>>({
    'hot-episodes': 1,
    'hot-podcasts': 1,
    'new-episodes': 1,
    'new-podcasts': 1,
  })
  const [filter, setFilter] = useState('')
  const [retrySeq, setRetrySeq] = useState(0)
  const [state, setState] = useState<ChartPageState>(() => {
    const cached = peekRankChartCache('hot-episodes', 0, PAGE_SIZE)
    if (cached && cached.ok) {
      return { status: 'ready', total: cached.total, items: cached.items }
    }
    return { status: 'loading', total: 0, items: [] }
  })
  const sectionRef = useRef<HTMLElement | null>(null)

  const currentPage = pages[activeKind]
  const offset = (currentPage - 1) * PAGE_SIZE

  useEffect(() => {
    const cached = peekRankChartCache(activeKind, offset, PAGE_SIZE)
    if (cached && cached.ok && retrySeq === 0) {
      setState({
        status: 'ready',
        total: cached.total,
        items: cached.items,
      })
      return
    }

    let cancelled = false
    setState((prev) => ({ ...prev, status: 'loading' }))

    getRankChartCached({ kind: activeKind, offset, limit: PAGE_SIZE })
      .then((result: RankChartResult) => {
        if (cancelled) return
        if (result.ok) {
          setState({
            status: 'ready',
            total: result.total,
            items: result.items,
          })
        } else {
          setState({ status: 'error', total: 0, items: [] })
        }
      })
      .catch(() => {
        if (cancelled) return
        setState({ status: 'error', total: 0, items: [] })
      })

    return () => {
      cancelled = true
    }
  }, [activeKind, offset, retrySeq])

  function handlePageChange(nextPage: number) {
    setPages((prev) => ({ ...prev, [activeKind]: Math.max(1, nextPage) }))
    setRetrySeq(0)
    window.setTimeout(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 40)
  }

  const meta = XYZRANK_CHARTS[activeKind]

  const filteredItems = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return state.items
    return state.items.filter((item) => {
      if (item.title.toLowerCase().includes(q)) return true
      if (item.genre.toLowerCase().includes(q)) return true
      if ('podcast' in item && item.podcast.toLowerCase().includes(q)) return true
      if ('author' in item && item.author.toLowerCase().includes(q)) return true
      return false
    })
  }, [state.items, filter])

  const tabItems = useMemo(
    () =>
      XYZRANK_CHART_ORDER.map((kind) => ({
        value: kind,
        label: XYZRANK_CHARTS[kind].label,
      })),
    [],
  )

  return (
    <section
      ref={sectionRef}
      className="mx-auto mt-10 max-w-[920px] scroll-mt-20"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 className="inline-flex items-center gap-1.5 font-heading text-[16px] font-bold tracking-[-0.01em] text-foreground">
            <Flame className="size-4 text-brand" aria-hidden="true" />
            中文播客榜
          </h2>
          <span className="text-[12px] text-muted-foreground">
            {meta.subtitle}
          </span>
          {state.total > 0 ? (
            <span className="text-[11px] text-muted-foreground/80 tabular-nums">
              共 {formatCount(state.total)} {meta.unitLabel}
            </span>
          ) : null}
        </div>

        <InputGroup size="sm" className="w-48 sm:w-56">
          <InputGroup.Addon align="start">
            <Search className="size-3.5" aria-hidden="true" />
          </InputGroup.Addon>
          <InputGroup.Input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="筛选当前页…"
            aria-label="筛选当前榜单"
          />
          {filter ? (
            <InputGroup.Addon align="end">
              <InputGroup.Button
                variant="ghost"
                onClick={() => setFilter('')}
                aria-label="清空筛选"
              >
                <X className="size-3" />
              </InputGroup.Button>
            </InputGroup.Addon>
          ) : null}
        </InputGroup>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <KumoTabs
          variant="segmented"
          size="sm"
          tabs={tabItems}
          value={activeKind}
          onValueChange={(value) => {
            setActiveKind(value as XyzrankChartKind)
            setFilter('')
            setRetrySeq(0)
          }}
        />
      </div>

      {state.status === 'loading' && state.items.length === 0 ? (
        <ChartSkeleton />
      ) : state.status === 'error' ? (
        <div className="mt-4 rounded-[6px] border border-dashed border-border px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-foreground">
            暂时无法获取「{meta.label}」
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            可能受网络或上游频率限制影响，请稍后重试。
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRetrySeq((n) => n + 1)}
            className="mt-3"
          >
            重试
          </Button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="mt-4 rounded-[6px] border border-dashed border-border px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-foreground">
            没有匹配的榜单条目
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            试试清空筛选词，或切换其他页码查看。
          </p>
        </div>
      ) : (
        <div
          className={cn(
            'mt-3 grid grid-cols-1 gap-x-6 gap-y-0.5 md:grid-cols-2',
            state.status === 'loading' && 'opacity-60 transition-opacity',
          )}
        >
          {meta.itemType === 'episode'
            ? (filteredItems as EpisodeSummary[]).map((item, index) => (
                <EpisodeChartRow
                  key={item.url}
                  item={item}
                  rank={item.rank ?? offset + index + 1}
                  onOpen={onOpen}
                />
              ))
            : (filteredItems as PodcastSummary[]).map((item, index) => (
                <PodcastChartRow
                  key={item.id}
                  item={item}
                  rank={item.rank ?? offset + index + 1}
                  onOpen={onOpen}
                />
              ))}
        </div>
      )}

      {state.total > PAGE_SIZE || currentPage > 1 ? (
        <div className="mt-4 border-t border-border pt-4">
          <Pagination
            page={currentPage}
            setPage={handlePageChange}
            perPage={PAGE_SIZE}
            totalCount={state.total}
            labels={PAGINATION_LABELS}
            className="justify-between gap-3"
          >
            <Pagination.Info>
              {({ page: current, totalCount }) => {
                const totalPages = Math.max(
                  1,
                  Math.ceil((totalCount ?? 0) / PAGE_SIZE),
                )
                return (
                  <span className="text-[12px] text-muted-foreground tabular-nums">
                    第 {current} / {totalPages} 页 · 共{' '}
                    {formatCount(totalCount ?? 0)} {meta.unitLabel}
                  </span>
                )
              }}
            </Pagination.Info>
            <Pagination.Controls controls="simple" className="grow-0" />
          </Pagination>
        </div>
      ) : null}

      <p className="mt-3 text-center text-[10.5px] text-muted-foreground/70 sm:text-left">
        点击任意小宇宙条目即可解析与试听
      </p>
    </section>
  )
}

function EpisodeChartRow({
  item,
  rank,
  onOpen,
}: {
  item: EpisodeSummary
  rank: number
  onOpen: (url: string) => void
}) {
  return (
    <button
      type="button"
      onPointerDown={() => prefetchXiaoyuzhou(item.url)}
      onClick={() => onOpen(item.url)}
      title={`解析：${item.title}`}
      className="group flex w-full items-center gap-2.5 rounded-[4px] px-1.5 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
    >
      <span
        className={cn(
          'w-6 shrink-0 text-center font-heading text-[13px] font-bold tabular-nums',
          rank <= 3 ? 'text-brand' : 'text-muted-foreground/60',
        )}
      >
        {rank}
      </span>
      <Cover
        src={item.image}
        alt=""
        className="size-10 shrink-0 rounded-[4px]"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-5 font-medium text-foreground transition-colors group-hover:text-brand">
          {item.title}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
          <span className="max-w-36 truncate">{item.podcast || '小宇宙'}</span>
          {item.genre ? (
            <Badge
              variant="secondary"
              className="h-4 px-1 py-0 text-[10px] leading-4"
            >
              {item.genre}
            </Badge>
          ) : null}
          {item.playCount > 0 ? (
            <span className="tabular-nums">{formatCount(item.playCount)} 播放</span>
          ) : null}
          {item.duration > 0 ? (
            <span className="hidden tabular-nums sm:inline">
              · {formatDuration(item.duration)}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  )
}

function PodcastChartRow({
  item,
  rank,
  onOpen,
}: {
  item: PodcastSummary
  rank: number
  onOpen: (url: string) => void
}) {
  const hasXiaoyuzhou = Boolean(item.url)

  const content = (
    <>
      <span
        className={cn(
          'w-6 shrink-0 text-center font-heading text-[13px] font-bold tabular-nums',
          rank <= 3 ? 'text-brand' : 'text-muted-foreground/60',
        )}
      >
        {rank}
      </span>
      <Cover
        src={item.image}
        alt=""
        className="size-10 shrink-0 rounded-[4px]"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13px] leading-5 font-medium text-foreground transition-colors group-hover:text-brand">
            {item.title}
          </span>
          {!hasXiaoyuzhou ? (
            <ExternalLink
              className="size-3 shrink-0 text-muted-foreground/70"
              aria-hidden="true"
            />
          ) : null}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
          {item.author ? (
            <span className="max-w-32 truncate">{item.author}</span>
          ) : null}
          {item.genre ? (
            <Badge
              variant="secondary"
              className="h-4 px-1 py-0 text-[10px] leading-4"
            >
              {item.genre}
            </Badge>
          ) : null}
          {item.avgPlayCount > 0 ? (
            <span className="tabular-nums">
              均播 {formatCount(item.avgPlayCount)}
            </span>
          ) : null}
          {item.trackCount > 0 ? (
            <span className="hidden tabular-nums sm:inline">
              · {item.trackCount} 期
            </span>
          ) : null}
        </span>
      </span>
    </>
  )

  if (!hasXiaoyuzhou) {
    return (
      <a
        href={item.externalUrl}
        target="_blank"
        rel="noreferrer noopener"
        title={`打开外部链接：${item.title}`}
        className="group flex w-full items-center gap-2.5 rounded-[4px] px-1.5 py-2 text-left no-underline transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
      >
        {content}
      </a>
    )
  }

  return (
    <button
      type="button"
      onPointerDown={() => prefetchXiaoyuzhou(item.url)}
      onClick={() => onOpen(item.url)}
      title={`解析播客：${item.title}`}
      className="group flex w-full items-center gap-2.5 rounded-[4px] px-1.5 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
    >
      {content}
    </button>
  )
}

function ChartSkeleton() {
  return (
    <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 md:grid-cols-2">
      {Array.from({ length: 10 }, (_, index) => (
        <div
          key={index}
          className="flex items-center gap-2.5 px-1.5 py-2"
          aria-hidden="true"
        >
          <span className="h-3 w-5 shrink-0 animate-pulse rounded-[2px] bg-muted" />
          <span className="size-10 shrink-0 animate-pulse rounded-[4px] bg-muted" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <span className="block h-3 w-4/5 animate-pulse rounded-full bg-muted" />
            <span className="block h-2.5 w-2/5 animate-pulse rounded-full bg-muted" />
          </span>
        </div>
      ))}
    </div>
  )
}
