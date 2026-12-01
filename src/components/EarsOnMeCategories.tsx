import { useEffect, useMemo, useRef, useState } from 'react'
import { Pagination } from '@cloudflare/kumo/components/pagination'
import { Select } from '@cloudflare/kumo/components/select'
import { Tabs as KumoTabs } from '@cloudflare/kumo/components/tabs'
import { LayoutGrid, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Cover } from '@/components/Cover'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  EARSONME_GENRES,
  type EarsOnMeCatalogItem,
  type EarsOnMeCatalogResult,
  type EarsOnMeSort,
} from '@/lib/earsonme'
import {
  getEarsOnMeCatalogCached,
  peekEarsOnMeCatalogCache,
  resolveEarsOnMePodcast,
} from '@/lib/earsonmeCatalog'
import { formatCount } from '@/lib/format'
import { cn } from '@/lib/utils'
import { prefetchXiaoyuzhou } from '@/lib/xiaoyuzhou'

interface EarsOnMeCategoriesProps {
  onOpen: (url: string) => void
  initialGenre?: string
  initialSort?: EarsOnMeSort
  initialPage?: number
  onStateChange?: (next: {
    genre: string
    sort: EarsOnMeSort
    page: number
  }) => void
  className?: string
}

const SORT_ITEMS: Record<EarsOnMeSort, string> = {
  latest_episode_published_at: '按最近更新',
  subscription_count: '按粉丝量',
  episode_count: '按集数',
}

export function EarsOnMeCategories({
  onOpen,
  initialGenre = '全部',
  initialSort = 'latest_episode_published_at',
  initialPage = 1,
  onStateChange,
  className,
}: EarsOnMeCategoriesProps) {
  const [genre, setGenre] = useState(initialGenre)
  const [sort, setSort] = useState<EarsOnMeSort>(initialSort)
  const [page, setPage] = useState(initialPage)
  const [data, setData] = useState<EarsOnMeCatalogResult | null>(() =>
    peekEarsOnMeCatalogCache(initialGenre, initialSort, initialPage),
  )
  const [loading, setLoading] = useState(() => !data)
  const [resolvingUuid, setResolvingUuid] = useState<string | null>(null)
  const [retrySeq, setRetrySeq] = useState(0)
  const sectionRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    setGenre(initialGenre)
  }, [initialGenre])

  useEffect(() => {
    setSort(initialSort)
  }, [initialSort])

  useEffect(() => {
    setPage(initialPage)
  }, [initialPage])

  useEffect(() => {
    const cached = peekEarsOnMeCatalogCache(genre, sort, page)
    if (cached && retrySeq === 0) {
      setData(cached)
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)

    getEarsOnMeCatalogCached({ genre, sort, page })
      .then((result) => {
        if (cancelled) return
        setData(result)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setData({
          ok: false,
          genre,
          sort,
          page,
          totalCount: 0,
          hasNextPage: false,
          items: [],
          error: '分类页面暂时无法访问，请稍后重试。',
        })
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [genre, sort, page, retrySeq])

  function updateQuery(
    nextGenre: string,
    nextSort: EarsOnMeSort,
    nextPage: number,
    scrollToSection = false,
  ) {
    setGenre(nextGenre)
    setSort(nextSort)
    setPage(nextPage)
    setRetrySeq(0)
    onStateChange?.({ genre: nextGenre, sort: nextSort, page: nextPage })
    if (scrollToSection) {
      window.setTimeout(() => {
        sectionRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        })
      }, 40)
    }
  }

  async function handleCardClick(item: EarsOnMeCatalogItem) {
    if (resolvingUuid) return
    setResolvingUuid(item.uuid)
    try {
      const resolved = await resolveEarsOnMePodcast({
        data: { uuid: item.uuid },
      })
      if (resolved.ok && resolved.xiaoyuzhouUrl) {
        prefetchXiaoyuzhou(resolved.xiaoyuzhouUrl)
        onOpen(resolved.xiaoyuzhouUrl)
        return
      }
      toast('这档节目暂未匹配到小宇宙来源', {
        description: `${item.title} 暂无可用的小宇宙链接。`,
      })
    } catch {
      toast.error('解析播客来源失败，请稍后重试')
    } finally {
      setResolvingUuid(null)
    }
  }

  const genreTabs = useMemo(
    () =>
      EARSONME_GENRES.map((itemGenre) => ({
        value: itemGenre,
        label: itemGenre,
        className:
          'px-2.5 text-[12px] aria-selected:font-medium aria-selected:text-brand',
      })),
    [],
  )

  return (
    <section
      ref={sectionRef}
      className={cn('mx-auto mt-10 max-w-[920px] scroll-mt-20', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <h2 className="inline-flex items-center gap-1.5 font-heading text-[16px] font-bold tracking-[-0.01em] text-foreground">
            <LayoutGrid className="size-4 text-brand" aria-hidden="true" />
            播客分类
          </h2>
          {data?.totalCount ? (
            <span className="text-[11.5px] text-muted-foreground tabular-nums">
              共 {formatCount(data.totalCount)} 档
            </span>
          ) : (
            <span className="text-[12px] text-muted-foreground">
              按领域浏览播客节目
            </span>
          )}
        </div>

        <Select
          size="sm"
          aria-label="排序方式"
          value={sort}
          onValueChange={(value) => {
            if (value) {
              updateQuery(genre, value as EarsOnMeSort, 1)
            }
          }}
          items={SORT_ITEMS}
          className="min-w-28"
        />
      </div>

      <KumoTabs
        variant="segmented"
        size="base"
        tabs={genreTabs}
        value={genre}
        onValueChange={(nextGenre) => updateQuery(nextGenre, sort, 1)}
        labels={{
          scrollStart: '向左浏览分类',
          scrollEnd: '向右浏览分类',
        }}
        className="mt-3"
      />

      {loading && !data ? (
        <CategorySkeleton />
      ) : data && !data.ok ? (
        <div className="mt-4 rounded-[6px] border border-dashed border-border px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-foreground">
            暂时无法加载「{genre}」分类
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {data.error ?? '分类页面暂时不可达，请稍后重试。'}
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
      ) : data && data.items.length === 0 ? (
        <div className="mt-4 rounded-[6px] border border-dashed border-border px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-foreground">
            该分类下暂时没有播客
          </p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            试试切换到其他分类或重置为「全部」。
          </p>
        </div>
      ) : (
        <>
          <div
            className={cn(
              'mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3',
              loading && 'opacity-60 transition-opacity',
            )}
          >
            {(data?.items ?? []).map((item) => {
              const busy = resolvingUuid === item.uuid
              return (
                <button
                  key={item.uuid}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCardClick(item)}
                  title={`打开并解析：${item.title}`}
                  className="group flex w-full flex-col gap-2 rounded-[6px] border border-border bg-card p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:border-brand focus-visible:outline-none"
                >
                  <div className="flex items-start gap-3">
                    <Cover
                      src={item.image}
                      alt=""
                      className="size-12 shrink-0 rounded-[5px]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-[13.5px] leading-5 font-semibold text-foreground transition-colors group-hover:text-brand">
                          {item.title}
                        </span>
                        {busy ? (
                          <Loader2
                            className="size-3.5 shrink-0 animate-spin text-brand"
                            aria-hidden="true"
                          />
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        {item.genre ? (
                          <Badge
                            variant="secondary"
                            className="h-4 px-1.5 py-0 text-[10px] leading-4"
                          >
                            {item.genre}
                          </Badge>
                        ) : null}
                        {item.subscriptionsText ? (
                          <span className="tabular-nums">
                            {item.subscriptionsText}
                          </span>
                        ) : null}
                        {item.episodesText ? (
                          <span className="tabular-nums">
                            {item.subscriptionsText ? '· ' : ''}
                            {item.episodesText}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {item.latestEpisodeTitle ? (
                    <p className="truncate border-t border-border/70 pt-2 text-[11.5px] leading-4 text-muted-foreground">
                      <span className="text-foreground/75">最新：</span>
                      {item.latestEpisodeTitle}
                      {item.latestEpisodeTime ? (
                        <span className="text-muted-foreground/70">
                          {' '}
                          · {item.latestEpisodeTime}
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                </button>
              )
            })}
          </div>

          {page > 1 || data?.hasNextPage ? (
            <div className="mt-5 border-t border-border pt-4">
              <Pagination
                page={page}
                hasNextPage={Boolean(data?.hasNextPage)}
                setPage={(next) => updateQuery(genre, sort, Math.max(1, next), true)}
                labels={{
                  navigation: '分类分页导航',
                  previousPage: '上一页',
                  nextPage: '下一页',
                }}
                className="justify-between gap-3"
              >
                <Pagination.Info>
                  {({ page: current }) => (
                    <span className="text-[12px] text-muted-foreground tabular-nums">
                      第 {current} 页
                      {data?.totalCount ? ` · 共 ${formatCount(data.totalCount)} 档` : ''}
                    </span>
                  )}
                </Pagination.Info>
                <Pagination.Controls controls="simple" className="grow-0" />
              </Pagination>
            </div>
          ) : null}
        </>
      )}

      <p className="mt-3 text-center text-[10.5px] text-muted-foreground/70 sm:text-left">
        点击任意播客卡片将自动匹配小宇宙链接并在站内打开
      </p>
    </section>
  )
}

function CategorySkeleton() {
  return (
    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          className="flex flex-col gap-2 rounded-[6px] border border-border bg-card p-3"
          aria-hidden="true"
        >
          <div className="flex items-start gap-3">
            <Skeleton className="size-12 shrink-0 rounded-[5px]" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3.5 w-3/4 rounded-full" />
              <Skeleton className="h-3 w-1/2 rounded-full" />
            </div>
          </div>
          <Skeleton className="mt-1 h-2.5 w-5/6 rounded-full" />
        </div>
      ))}
    </div>
  )
}
