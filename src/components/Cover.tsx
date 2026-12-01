import { useState } from 'react'
import { Disc3 } from 'lucide-react'

import { cn } from '@/lib/utils'

export function Cover({
  src,
  alt,
  className,
  priority = false,
}: {
  src: string
  alt: string
  className?: string
  priority?: boolean
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = !src || failedSrc === src

  if (failed) {
    return (
      <div
        className={cn(
          'grid place-items-center bg-muted text-muted-foreground',
          className,
        )}
      >
        <Disc3 className="size-1/3 opacity-40" aria-hidden="true" />
      </div>
    )
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(src)}
      className={cn('object-cover', className)}
    />
  )
}
