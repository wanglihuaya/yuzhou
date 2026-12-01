'use client'

import * as React from 'react'
import { Progress as KumoProgressPrimitive } from '@cloudflare/kumo/primitives/progress'

import { cn } from '@/lib/utils'

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof KumoProgressPrimitive.Root>) {
  return (
    <KumoProgressPrimitive.Root
      data-slot="progress"
      value={value}
      className={cn('w-full', className)}
      {...props}
    >
      <KumoProgressPrimitive.Track className="relative h-full w-full overflow-hidden rounded-full bg-kumo-fill">
        <KumoProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className="h-full bg-kumo-brand transition-[width] duration-200 ease-out"
        />
      </KumoProgressPrimitive.Track>
    </KumoProgressPrimitive.Root>
  )
}

export { Progress }
