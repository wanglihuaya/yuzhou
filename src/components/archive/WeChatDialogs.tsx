import { Copy, Link2 } from 'lucide-react'

import { InlineCitation } from '@/components/ai-elements/inline-citation'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export interface WeChatHintState {
  open: boolean
  href?: string
}

export function WeChatNotice({
  onCopy,
}: {
  onCopy: () => Promise<boolean>
}) {
  const pageUrl =
    typeof window !== 'undefined' ? window.location.href : ''

  return (
    // Sits above the ruled-paper background, which is a positioned layer.
    <div className="relative z-10 border-b border-brand/15 bg-brand-muted">
      <div className="mx-auto flex w-full max-w-[980px] items-center gap-2 px-5 py-1.5 sm:px-6">
        <p className="min-w-0 flex-1 truncate text-[11px] leading-4 text-muted-foreground">
          <span className="font-medium text-foreground">
            微信内无法直接保存文件
          </span>
          ，点右上角 ··· 用浏览器打开
        </p>
        <InlineCitation title="本页链接" url={pageUrl}>
          <button
            type="button"
            onClick={() => void onCopy()}
            className="shrink-0 rounded-[3px] px-1.5 py-0.5 text-[11px] font-medium text-brand transition-colors hover:bg-background/70"
          >
            复制链接
          </button>
        </InlineCitation>
      </div>
    </div>
  )
}

export function WeChatDownloadDialog({
  state,
  onOpenChange,
  onCopyPage,
  onCopyDownload,
}: {
  state: WeChatHintState
  onOpenChange: (open: boolean) => void
  onCopyPage: () => Promise<boolean>
  onCopyDownload: (href: string) => Promise<boolean>
}) {
  const steps = [
    '点右上角的 ··· 菜单',
    '选择「在浏览器打开」',
    '在浏览器里回到本页，再点下载',
  ]

  const pageUrl =
    typeof window !== 'undefined' ? window.location.href : ''

  async function handleCopyPage() {
    const copied = await onCopyPage()
    if (copied) {
      onOpenChange(false)
    }
  }

  async function handleCopyDownload(href: string) {
    const copied = await onCopyDownload(href)
    if (copied) {
      onOpenChange(false)
    }
  }

  return (
    <Dialog open={state.open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-[18px] font-bold tracking-tight">
            微信内不能直接下载
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-6">
            微信内置浏览器会拦截文件下载。把页面交给系统浏览器，文件就能正常保存。
          </DialogDescription>
        </DialogHeader>

        <ol className="grid gap-3">
          {steps.map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-[3px] bg-brand-muted text-[11px] font-medium text-brand">
                {index + 1}
              </span>
              <span className="pt-0.5 text-[13px] leading-5 text-foreground/90">
                {step}
              </span>
            </li>
          ))}
        </ol>

        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <InlineCitation
            contentClassName="z-[70]"
            title="本页链接"
            url={pageUrl}
          >
            <Button
              type="button"
              onClick={() => void handleCopyPage()}
              className="h-10 flex-1 rounded-[4px] text-[13px]"
            >
              <Copy className="size-4" />
              复制本页链接
            </Button>
          </InlineCitation>
          {state.href ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopyDownload(state.href!)}
              className="h-10 flex-1 rounded-[4px] text-[13px]"
            >
              <Link2 className="size-4" />
              复制下载地址
            </Button>
          ) : null}
        </div>

        <p className="text-[11px] leading-5 text-muted-foreground">
          复制后打开 Safari 或系统浏览器，粘贴访问即可下载。
        </p>
      </DialogContent>
    </Dialog>
  )
}
