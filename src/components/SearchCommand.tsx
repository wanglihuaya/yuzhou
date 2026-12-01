import { Suspense, lazy, useEffect, useState } from 'react'
import { Search as SearchIcon } from 'lucide-react'

const LazySearchDialog = lazy(() => import('./SearchDialog'))

/**
 * Header search trigger and Cmd/Ctrl+K shortcut.
 * The heavy cmdk + Radix dialog bundle is only loaded once opened or hovered.
 */
export function SearchCommand() {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [shortcut, setShortcut] = useState('⌘K')

  useEffect(() => {
    const isApple = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
    setShortcut(isApple ? '⌘K' : 'Ctrl K')
  }, [])

  // Cmd+K on Apple platforms, Ctrl+K everywhere else.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) {
        return
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) {
        return
      }
      if (event.key.toLowerCase() !== 'k' && event.code !== 'KeyK') {
        return
      }

      event.preventDefault()
      setMounted(true)
      setOpen((current) => !current)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const preload = () => {
    void import('./SearchDialog')
  }

  const triggerOpen = () => {
    setMounted(true)
    setOpen(true)
  }

  return (
    <>
      <button
        type="button"
        onClick={triggerOpen}
        onPointerEnter={preload}
        onFocus={preload}
        aria-label="搜索小宇宙"
        aria-keyshortcuts="Meta+K Control+K"
        title={`搜索小宇宙（${shortcut}）`}
        className="grid size-9 place-items-center rounded-[4px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none sm:hidden"
      >
        <SearchIcon className="size-[18px]" />
      </button>

      <button
        type="button"
        onClick={triggerOpen}
        onPointerEnter={preload}
        onFocus={preload}
        aria-label="搜索小宇宙"
        aria-keyshortcuts="Meta+K Control+K"
        title={`搜索小宇宙（${shortcut}）`}
        className="hidden h-8 w-[168px] items-center gap-2 rounded-[4px] border border-border bg-background px-2.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none sm:flex"
      >
        <SearchIcon className="size-3.5 shrink-0" />
        <span className="flex-1">搜索</span>
        <kbd className="rounded-[2px] border border-border bg-muted/60 px-1 font-sans text-[10px] leading-4 text-muted-foreground/80">
          {shortcut}
        </kbd>
      </button>

      {mounted ? (
        <Suspense fallback={null}>
          <LazySearchDialog open={open} onOpenChange={setOpen} />
        </Suspense>
      ) : null}
    </>
  )
}
