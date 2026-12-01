'use client'

import * as React from 'react'
import { DropdownMenu as KumoDropdownMenu } from '@cloudflare/kumo/components/dropdown'

import { cn } from '@/lib/utils'

function DropdownMenu({
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu>) {
  return <KumoDropdownMenu {...props} />
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.Portal>) {
  return <KumoDropdownMenu.Portal {...props} />
}

function DropdownMenuTrigger({
  asChild = false,
  children,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.Trigger> & {
  asChild?: boolean
}) {
  void asChild
  return (
    <KumoDropdownMenu.Trigger data-slot="dropdown-menu-trigger" {...props}>
      {children}
    </KumoDropdownMenu.Trigger>
  )
}

function DropdownMenuContent({
  className,
  align = 'start',
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.Content>) {
  return (
    <KumoDropdownMenu.Content
      data-slot="dropdown-menu-content"
      align={align}
      sideOffset={sideOffset}
      className={cn(
        'z-50 min-w-36 rounded-[8px] border border-border bg-popover p-1 text-popover-foreground shadow-[0_10px_30px_-12px_rgb(0_0_0/0.18)] ring-0',
        className,
      )}
      {...props}
    />
  )
}

const InMenuGroupContext = React.createContext(false)

function DropdownMenuGroup({
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.Group>) {
  return (
    <InMenuGroupContext.Provider value={true}>
      <KumoDropdownMenu.Group {...props} />
    </InMenuGroupContext.Provider>
  )
}

function DropdownMenuItem({
  className,
  variant = 'default',
  ...props
}: Omit<React.ComponentProps<typeof KumoDropdownMenu.Item>, 'variant'> & {
  variant?: 'default' | 'destructive' | 'danger'
}) {
  return (
    <KumoDropdownMenu.Item
      data-slot="dropdown-menu-item"
      variant={variant === 'destructive' ? 'danger' : variant}
      className={cn(
        'rounded-[4px] px-2 py-1.5 text-[13px] data-highlighted:bg-muted data-highlighted:text-foreground',
        className,
      )}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.CheckboxItem>) {
  return (
    <KumoDropdownMenu.CheckboxItem
      className={cn('rounded-[4px] text-[13px]', className)}
      {...props}
    />
  )
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.RadioGroup>) {
  return (
    <InMenuGroupContext.Provider value={true}>
      <KumoDropdownMenu.RadioGroup {...props} />
    </InMenuGroupContext.Provider>
  )
}

function DropdownMenuRadioItem({
  className,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.RadioItem>) {
  return (
    <KumoDropdownMenu.RadioItem
      className={cn('rounded-[4px] text-[13px]', className)}
      {...props}
    />
  )
}

function DropdownMenuLabel({
  className,
  inset,
  style,
  children,
  id,
}: React.ComponentProps<typeof KumoDropdownMenu.Label>) {
  const inGroup = React.useContext(InMenuGroupContext)
  const resolvedClass = typeof className === 'string' ? className : undefined
  const labelClass = cn(
    'px-2 py-1 text-[11px] font-medium text-muted-foreground',
    inset && 'pl-8',
    resolvedClass,
  )
  if (!inGroup) {
    return (
      <div
        id={id}
        role="presentation"
        data-slot="dropdown-menu-label"
        style={typeof style === 'function' ? undefined : style}
        className={labelClass}
      >
        {children}
      </div>
    )
  }
  return (
    <KumoDropdownMenu.Label
      id={id}
      data-slot="dropdown-menu-label"
      inset={inset}
      style={style}
      className={labelClass}
    >
      {children}
    </KumoDropdownMenu.Label>
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.Separator>) {
  return (
    <KumoDropdownMenu.Separator
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<'span'>) {
  return <KumoDropdownMenu.Shortcut className={className} {...props} />
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.Sub>) {
  return <KumoDropdownMenu.Sub {...props} />
}

function DropdownMenuSubTrigger({
  className,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.SubTrigger>) {
  return (
    <KumoDropdownMenu.SubTrigger
      className={cn('rounded-[4px] text-[13px]', className)}
      {...props}
    />
  )
}

function DropdownMenuSubContent({
  className,
  ...props
}: React.ComponentProps<typeof KumoDropdownMenu.SubContent>) {
  return (
    <KumoDropdownMenu.SubContent
      className={cn(
        'z-50 min-w-28 rounded-[8px] border border-border bg-popover p-1 text-popover-foreground ring-0',
        className,
      )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
}
