import { X } from 'lucide-react'
import { Dialog as KumoDialogPrimitive } from '@cloudflare/kumo/primitives/dialog'

import { useLibrary } from '@/components/LibraryProvider'
import { LibraryPanel } from '@/components/LibrarySidebar'

export default function MobileLibrarySheetDialog() {
  const { sidebarOpen, setSidebarOpen } = useLibrary()

  return (
    <KumoDialogPrimitive.Root
      open={sidebarOpen}
      onOpenChange={(open) => setSidebarOpen(open)}
    >
      <KumoDialogPrimitive.Portal>
        <KumoDialogPrimitive.Backdrop className="fixed inset-0 z-[60] bg-black/35 transition-opacity duration-200 supports-backdrop-filter:backdrop-blur-sm data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <KumoDialogPrimitive.Popup className="fixed inset-y-0 right-0 z-[60] flex h-dvh w-[86vw] max-w-[340px] flex-col border-l border-border bg-background px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[-16px_0_48px_-24px_rgb(0_0_0/0.35)] outline-none transition-transform duration-200 data-starting-style:translate-x-full data-ending-style:translate-x-full">
          <KumoDialogPrimitive.Title className="sr-only">
            收藏与历史
          </KumoDialogPrimitive.Title>
          <KumoDialogPrimitive.Description className="sr-only">
            本地保存的收藏播客与打开过的单集和播客
          </KumoDialogPrimitive.Description>

          <div className="mb-3 flex h-8 shrink-0 items-center justify-between gap-3">
            <p className="font-heading text-[16px] font-bold tracking-[-0.01em] text-foreground">
              我的声音
            </p>
            <KumoDialogPrimitive.Close
              render={
                <button
                  type="button"
                  aria-label="关闭"
                  className="grid size-8 place-items-center rounded-[4px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              }
            />
          </div>

          <LibraryPanel onNavigate={() => setSidebarOpen(false)} />
        </KumoDialogPrimitive.Popup>
      </KumoDialogPrimitive.Portal>
    </KumoDialogPrimitive.Root>
  )
}
