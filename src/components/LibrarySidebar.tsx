import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Bookmark, ChevronRight, Clock, Heart, Rss, X } from 'lucide-react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'

import { Cover } from '@/components/Cover'
import { useLibrary } from '@/components/LibraryProvider'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { canonicalLibraryUrl, type LibraryItem } from '@/lib/library'
import { cn } from '@/lib/utils'
import { prefetchXiaoyuzhou, xiaoyuzhouRouteTarget } from '@/lib/xiaoyuzhou'

const LazyMobileLibrarySheet = lazy(() => import('./MobileLibrarySheet'))

/** Header button: opens the drawer on mobile, toggles the panel on desktop. */
export function LibraryTrigger() {
  const { setSidebarOpen, desktopPanelOpen, setDesktopPanelOpen } =
    useLibrary()

  const preloadSheet = () => {
    void import('./MobileLibrarySheet')
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setSidebarOpen(true)}
        onPointerEnter={preloadSheet}
        onFocus={preloadSheet}
        title="收藏与历史"
        aria-label="打开收藏与历史"
        className="grid size-9 place-items-center rounded-[4px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none lg:hidden"
      >
        <Bookmark className="size-[18px]" />
      </button>

      <button
        type="button"
        onClick={() => setDesktopPanelOpen(!desktopPanelOpen)}
        title={desktopPanelOpen ? '收起我的声音' : '打开我的声音'}
        aria-label={desktopPanelOpen ? '收起我的声音' : '打开我的声音'}
        aria-expanded={desktopPanelOpen}
        className={cn(
          'hidden size-9 place-items-center rounded-[4px] transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none lg:grid',
          desktopPanelOpen
            ? 'text-brand'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <Bookmark className="size-[18px]" />
      </button>
    </>
  )
}

/** Floating panel anchored to the right edge on wide screens. */
export function DesktopLibrarySidebar() {
  const { desktopPanelOpen, setDesktopPanelOpen } = useLibrary()

  if (!desktopPanelOpen) {
    return null
  }

  return (
    <aside
      aria-label="我的声音"
      className="fixed top-[76px] right-2 z-40 hidden max-h-[min(560px,calc(100dvh_-_6.25rem))] min-h-0 w-[220px] flex-col overflow-hidden rounded-[8px] border border-border bg-background shadow-[0_12px_40px_-18px_rgb(0_0_0/0.3)] lg:flex"
    >
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 pr-2 pl-3">
        <p className="font-heading text-[14px] font-bold tracking-[-0.01em] text-foreground">
          我的声音
        </p>
        <button
          type="button"
          onClick={() => setDesktopPanelOpen(false)}
          title="收起"
          aria-label="收起我的声音"
          className="grid size-7 place-items-center rounded-[4px] text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        <LibraryPanel />
      </div>
    </aside>
  )
}

/** Right-side drawer used below the desktop breakpoint. */
export function MobileLibrarySheet() {
  const { sidebarOpen } = useLibrary()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    if (sidebarOpen) {
      setMounted(true)
    }
  }, [sidebarOpen])

  if (!mounted) {
    return null
  }

  return (
    <Suspense fallback={null}>
      <LazyMobileLibrarySheet />
    </Suspense>
  )
}

export function LibraryPanel({ onNavigate }: { onNavigate?: () => void }) {
  const {
    history,
    favorites,
    removeFavorite,
    removeHistory,
    clearHistory,
    restoreHistory,
  } = useLibrary()
  const navigate = useNavigate()
  const location = useLocation()

  const activeUrl = useMemo(() => {
    const search = location.search as { url?: string }
    return (
      canonicalLibraryUrl(search.url) ?? canonicalLibraryUrl(location.pathname)
    )
  }, [location.pathname, location.search])

  function openItem(item: LibraryItem) {
    onNavigate?.()
    const target = xiaoyuzhouRouteTarget(item.url)
    if (target) {
      void navigate(target)
      return
    }
    void navigate({ to: '/', search: { url: item.url } })
  }

  function handleClearHistory() {
    const snapshot = history
    clearHistory()
    toast('已清空历史记录', {
      action: {
        label: '撤销',
        onClick: () => restoreHistory(snapshot),
      },
    })
  }

  return (
    <Tabs
      defaultValue="favorites"
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      <TabsList className="h-8 w-full rounded-[5px]">
        <TabsTrigger value="favorites" className="h-full text-[12px]">
          收藏
          {favorites.length > 0 ? (
            <span className="text-[10px] text-muted-foreground tabular-nums">
              {favorites.length}
            </span>
          ) : null}
        </TabsTrigger>
        <TabsTrigger value="history" className="h-full text-[12px]">
          历史
          {history.length > 0 ? (
            <span className="text-[10px] text-muted-foreground tabular-nums">
              {history.length}
            </span>
          ) : null}
        </TabsTrigger>
      </TabsList>

      <TabsContent
        value="favorites"
        className="mt-0 flex min-h-0 flex-1 flex-col outline-none"
      >
        {favorites.length > 0 ? (
          <div className="-mx-1.5 min-h-0 flex-1 overflow-y-auto pb-2">
            {favorites.map((item) => (
              <LibraryRow
                key={item.url}
                item={item}
                active={item.url === activeUrl}
                onOpen={() => openItem(item)}
                onRemove={() => removeFavorite(item.url)}
                removeLabel={`取消收藏 ${item.title}`}
                removeTitle="取消收藏"
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Heart className="size-4" />}
            text="还没有收藏。打开一个播客，点「收藏」就会出现在这里。"
          />
        )}
      </TabsContent>

      <TabsContent
        value="history"
        className="mt-0 flex min-h-0 flex-1 flex-col outline-none"
      >
        {history.length > 0 ? (
          <>
            <div className="mb-1 flex items-center justify-between px-1.5">
              <span className="text-[10px] tracking-[0.16em] text-muted-foreground/60 uppercase">
                Recent
              </span>
              <button
                type="button"
                onClick={handleClearHistory}
                className="rounded-[3px] px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                清空
              </button>
            </div>
            <div className="-mx-1.5 min-h-0 flex-1 overflow-y-auto pb-2">
              {history.map((item) => (
                <LibraryRow
                  key={item.url}
                  item={item}
                  active={item.url === activeUrl}
                  onOpen={() => openItem(item)}
                  onRemove={() => removeHistory(item.url)}
                  removeLabel={`删除历史 ${item.title}`}
                  removeTitle="删除此条"
                />
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            icon={<Clock className="size-4" />}
            text="打开过的单集和播客会按时间出现在这里。"
          />
        )}
      </TabsContent>

      <div className="shrink-0 border-t border-border pt-2">
        <Link
          to="/subscriptions"
          onClick={() => onNavigate?.()}
          className="flex w-full items-center justify-between rounded-[4px] px-2 py-1.5 text-[12px] font-medium text-muted-foreground no-underline transition-colors hover:bg-muted hover:text-foreground"
        >
          <span className="inline-flex items-center gap-1.5">
            <Rss className="size-3.5 text-brand" aria-hidden="true" />
            订阅列表 / 导入 OPML
          </span>
          <ChevronRight className="size-3.5 opacity-60" aria-hidden="true" />
        </Link>
      </div>
    </Tabs>
  )
}

function LibraryRow({
  item,
  active,
  onOpen,
  onRemove,
  removeLabel,
  removeTitle,
}: {
  item: LibraryItem
  active: boolean
  onOpen: () => void
  onRemove?: () => void
  removeLabel?: string
  removeTitle?: string
}) {
  return (
    <div className="group relative">
      <button
        type="button"
        onPointerDown={() => prefetchXiaoyuzhou(item.url)}
        onClick={onOpen}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-[4px] py-1.5 pr-2 pl-1.5 text-left transition-colors hover:bg-muted',
          active && 'bg-brand-muted/70 hover:bg-brand-muted',
          onRemove && 'pr-9',
        )}
      >
        <Cover
          src={item.image}
          alt=""
          className="size-8 shrink-0 rounded-[3px]"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] leading-5 font-medium text-foreground">
            {item.title}
          </span>
          <span className="block truncate text-[11px] leading-4 text-muted-foreground">
            {item.subtitle || (item.kind === 'episode' ? '单集' : '播客')}
          </span>
        </span>
      </button>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel ?? `移除 ${item.title}`}
          title={removeTitle ?? '移除'}
          className="absolute top-1/2 right-1 grid size-7 -translate-y-1/2 place-items-center rounded-[3px] text-muted-foreground/60 opacity-100 transition-colors hover:bg-background hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

function EmptyState({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="flex min-h-32 flex-1 flex-col items-center justify-center gap-2 rounded-[5px] border border-dashed border-border px-4 py-8 text-center">
      <span className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground">
        {icon}
      </span>
      <p className="max-w-40 text-[11.5px] leading-5 text-muted-foreground">
        {text}
      </p>
    </div>
  )
}
