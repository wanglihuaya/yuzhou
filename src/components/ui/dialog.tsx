'use client'

import * as React from 'react'
import { Dialog as KumoDialog } from '@cloudflare/kumo/components/dialog'
import { XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface DialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  children?: React.ReactNode
}

function Dialog({ onOpenChange, ...props }: DialogProps) {
  return (
    <KumoDialog.Root
      onOpenChange={onOpenChange ? (open) => onOpenChange(open) : undefined}
      {...props}
    />
  )
}

function DialogTrigger({
  asChild = false,
  children,
  ...props
}: React.ComponentProps<typeof KumoDialog.Trigger> & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <KumoDialog.Trigger render={children} {...props} />
  }
  return <KumoDialog.Trigger {...props}>{children}</KumoDialog.Trigger>
}

function DialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

function DialogClose({
  asChild = false,
  children,
  ...props
}: React.ComponentProps<typeof KumoDialog.Close> & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <KumoDialog.Close render={children} {...props} />
  }
  return <KumoDialog.Close {...props}>{children}</KumoDialog.Close>
}

function DialogOverlay() {
  return null
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  size = 'base',
}: {
  className?: string
  children: React.ReactNode
  showCloseButton?: boolean
  size?: 'base' | 'sm' | 'lg' | 'xl'
}) {
  return (
    <KumoDialog
      size={size}
      className={cn(
        'fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-[10px] border border-border bg-popover p-5 text-sm text-popover-foreground shadow-[0_10px_30px_-12px_rgb(0_0_0/0.22)] ring-0 outline-none sm:w-full sm:max-w-sm',
        className,
      )}
    >
      {children}
      {showCloseButton ? (
        <KumoDialog.Close
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="关闭弹窗"
              className="absolute top-2.5 right-2.5"
            >
              <XIcon className="size-4" />
            </Button>
          }
        />
      ) : null}
    </KumoDialog>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2', className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        '-mx-5 -mb-5 flex flex-col-reverse gap-2 rounded-b-[10px] border-t border-border bg-muted/50 p-4 sm:flex-row sm:justify-end',
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton ? (
        <KumoDialog.Close render={<Button variant="outline">关闭</Button>} />
      ) : null}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof KumoDialog.Title>) {
  return (
    <KumoDialog.Title
      data-slot="dialog-title"
      className={cn('text-base leading-none font-medium text-foreground', className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof KumoDialog.Description>) {
  return (
    <KumoDialog.Description
      data-slot="dialog-description"
      className={cn(
        'text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground',
        className,
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
