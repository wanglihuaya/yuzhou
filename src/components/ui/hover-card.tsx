'use client'

import * as React from 'react'
import { PreviewCard as KumoPreviewCard } from '@cloudflare/kumo/primitives/preview-card'

import { cn } from '@/lib/utils'

const DelayContext = React.createContext<{
  openDelay?: number
  closeDelay?: number
}>({})

function HoverCard({
  openDelay = 120,
  closeDelay = 100,
  ...props
}: React.ComponentProps<typeof KumoPreviewCard.Root> & {
  openDelay?: number
  closeDelay?: number
}) {
  return (
    <DelayContext.Provider value={{ openDelay, closeDelay }}>
      <KumoPreviewCard.Root {...props} />
    </DelayContext.Provider>
  )
}

function HoverCardTrigger({
  asChild = false,
  children,
  ...props
}: React.ComponentProps<typeof KumoPreviewCard.Trigger> & {
  asChild?: boolean
}) {
  const { openDelay, closeDelay } = React.useContext(DelayContext)
  if (asChild && React.isValidElement(children)) {
    return (
      <KumoPreviewCard.Trigger
        delay={openDelay}
        closeDelay={closeDelay}
        render={children}
        {...props}
      />
    )
  }
  return (
    <KumoPreviewCard.Trigger
      delay={openDelay}
      closeDelay={closeDelay}
      {...props}
    >
      {children}
    </KumoPreviewCard.Trigger>
  )
}

function HoverCardContent({
  className,
  align = 'center',
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof KumoPreviewCard.Popup> & {
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
}) {
  return (
    <KumoPreviewCard.Portal>
      <KumoPreviewCard.Positioner
        align={align}
        sideOffset={sideOffset}
        className="z-[70] outline-none"
      >
        <KumoPreviewCard.Popup
          data-slot="hover-card-content"
          className={cn(
            'w-64 rounded-[8px] border border-border bg-popover p-2.5 text-sm text-popover-foreground shadow-[0_10px_30px_-12px_rgb(0_0_0/0.18)] outline-hidden transition-[transform,scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0',
            className,
          )}
          {...props}
        />
      </KumoPreviewCard.Positioner>
    </KumoPreviewCard.Portal>
  )
}

export { HoverCard, HoverCardContent, HoverCardTrigger }
