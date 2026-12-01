'use client'

import * as React from 'react'
import { Tabs as KumoTabsPrimitive } from '@cloudflare/kumo/primitives/tabs'

import { cn } from '@/lib/utils'

function Tabs({
  className,
  orientation = 'horizontal',
  ...props
}: React.ComponentProps<typeof KumoTabsPrimitive.Root>) {
  return (
    <KumoTabsPrimitive.Root
      data-slot="tabs"
      orientation={orientation}
      className={cn('group/tabs flex flex-col gap-2', className)}
      {...props}
    />
  )
}

function TabsList({
  className,
  children,
  ...props
}: React.ComponentProps<typeof KumoTabsPrimitive.List> & {
  variant?: 'default' | 'line'
}) {
  return (
    <KumoTabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'kumo-tabs-list relative inline-flex h-8 w-fit items-center rounded-[5px] bg-kumo-recessed p-0.5 text-kumo-subtle ring ring-kumo-hairline/70',
        className,
      )}
      {...props}
    >
      {children}
      <KumoTabsPrimitive.Indicator
        render={(indicatorProps) => (
          <div
            {...indicatorProps}
            className="absolute top-(--active-tab-top) left-0 z-0 h-(--active-tab-height) w-(--active-tab-width) translate-x-(--active-tab-left) rounded-[4px] bg-kumo-base shadow-xs ring ring-kumo-line transition-all duration-200"
          />
        )}
      />
    </KumoTabsPrimitive.List>
  )
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof KumoTabsPrimitive.Tab>) {
  return (
    <KumoTabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        'relative z-1 inline-flex h-full flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[4px] px-2.5 text-sm font-medium whitespace-nowrap text-kumo-subtle transition-colors select-none hover:text-kumo-default focus-visible:ring-2 focus-visible:ring-kumo-brand focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 aria-selected:text-kumo-default',
        className,
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof KumoTabsPrimitive.Panel>) {
  return (
    <KumoTabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn('flex-1 text-sm outline-none', className)}
      {...props}
    />
  )
}

export { Tabs, TabsContent, TabsList, TabsTrigger }
