import * as React from 'react'
import { cn } from '@/lib/utils'

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('skeleton rounded-[4px] bg-kumo-tint', className)}
      {...props}
    />
  )
}

export { Skeleton }
