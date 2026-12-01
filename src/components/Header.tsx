import { Link, useLocation } from '@tanstack/react-router'
import { LayoutGrid, Rss } from 'lucide-react'

import { useSubscriptions } from '@/lib/subscriptions'
import { cn } from '@/lib/utils'

import { Brand } from './Logo'
import { LibraryTrigger } from './LibrarySidebar'
import { SearchCommand } from './SearchCommand'
import ThemeToggle from './ThemeToggle'

export default function Header() {
  const subscriptions = useSubscriptions()
  const location = useLocation()
  const onCategories = location.pathname === '/categories'
  const onSubscriptions = location.pathname === '/subscriptions'

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background/65 pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-14 w-full max-w-[980px] items-center gap-3 px-5 sm:h-[60px] sm:px-6">
        <Link
          to="/"
          search={{ url: undefined }}
          className="flex min-w-0 items-center no-underline"
        >
          <Brand />
        </Link>

        <nav className="ml-auto flex items-center gap-1">
          <SearchCommand />
          <Link
            to="/categories"
            search={{ genre: undefined, sort: undefined, page: undefined }}
            aria-label="播客分类"
            title="按分类浏览播客"
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-[4px] px-2 text-[12px] font-medium no-underline transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none sm:h-8 sm:px-2.5',
              onCategories
                ? 'bg-brand-muted/70 text-brand'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <LayoutGrid className="size-4 sm:size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">分类</span>
          </Link>
          <Link
            to="/subscriptions"
            aria-label="我的订阅"
            title="我的订阅（导入小宇宙 OPML）"
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-[4px] px-2 text-[12px] font-medium no-underline transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none sm:h-8 sm:px-2.5',
              onSubscriptions
                ? 'bg-brand-muted/70 text-brand'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Rss className="size-4 sm:size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">订阅</span>
            {subscriptions.length > 0 ? (
              <span className="hidden rounded-[2px] bg-muted px-1 text-[10px] leading-4 text-muted-foreground tabular-nums sm:inline">
                {subscriptions.length}
              </span>
            ) : null}
          </Link>
          <LibraryTrigger />
          <ThemeToggle />
        </nav>
      </div>
    </header>
  )
}
