import { useSyncExternalStore } from 'react'
import { Check, Download } from 'lucide-react'

import { useAudioPlayer } from '@/components/AudioPlayer'
import { Progress } from '@/components/ui/progress'
import {
  getDownloadProgress,
  subscribeDownloadProgress,
} from '@/lib/download-progress'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'

export function TransferPanel() {
  const { track } = useAudioPlayer()
  const transfer = useSyncExternalStore(
    subscribeDownloadProgress,
    getDownloadProgress,
    () => null,
  )

  if (!transfer) {
    return null
  }

  const percent =
    transfer.total && transfer.total > 0
      ? Math.min(100, Math.round((transfer.received / transfer.total) * 100))
      : null

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'fixed inset-x-4 z-50 rounded-[6px] border border-border bg-popover p-4 shadow-[0_12px_36px_-12px_rgb(0_0_0/0.22)] sm:inset-x-auto sm:right-6 sm:w-[320px]',
        track
          ? 'bottom-[calc(6rem+env(safe-area-inset-bottom))]'
          : 'bottom-[max(1rem,env(safe-area-inset-bottom))]',
      )}
    >
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-muted text-brand">
          {transfer.done ? (
            <Check className="size-4" />
          ) : (
            <Download className="size-4 animate-pulse" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">{transfer.label}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            {transfer.done
              ? '已保存'
              : `${formatBytes(transfer.received)}${
                  transfer.total ? ` / ${formatBytes(transfer.total)}` : ''
                }`}
          </p>
        </div>
        {percent !== null ? (
          <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
            {percent}%
          </span>
        ) : null}
      </div>
      <Progress value={percent ?? 0} className="mt-3 h-1 rounded-[1px]" />
      <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
        {transfer.done
          ? '下载完成。'
          : '正在从 CDN 直连下载，完成后文件才会写入磁盘。'}
      </p>
    </div>
  )
}
