import * as React from 'react'
import {
  Badge as KumoBadge,
  KUMO_BADGE_BASE_STYLES,
  type BadgeVariant as KumoBadgeVariant,
} from '@cloudflare/kumo/components/badge'
import { cn } from '@/lib/utils'

type LegacyBadgeVariant =
  | 'default'
  | 'secondary'
  | 'destructive'
  | 'outline'
  | 'ghost'
  | 'link'

const BADGE_VARIANT_MAP: Record<LegacyBadgeVariant, KumoBadgeVariant> = {
  default: 'primary',
  secondary: 'secondary',
  destructive: 'error',
  outline: 'outline',
  ghost: 'secondary',
  link: 'outline',
}

export function badgeVariants({
  variant = 'default',
}: { variant?: LegacyBadgeVariant } = {}) {
  return cn(
    KUMO_BADGE_BASE_STYLES,
    'rounded-[3px]',
    variant === 'default' && 'bg-primary text-primary-foreground',
    variant === 'secondary' && 'bg-muted text-muted-foreground',
    variant === 'outline' && 'border border-border bg-transparent text-muted-foreground',
    variant === 'destructive' && 'bg-destructive/10 text-destructive',
    variant === 'ghost' && 'bg-transparent text-muted-foreground',
    variant === 'link' && 'bg-transparent text-primary underline-offset-4 hover:underline',
  )
}

export interface BadgeProps extends React.ComponentProps<'span'> {
  variant?: LegacyBadgeVariant
  asChild?: boolean
}

function Badge({
  className,
  variant = 'default',
  asChild = false,
  children,
  ...props
}: BadgeProps) {
  if (asChild && React.isValidElement<{ className?: string }>(children)) {
    return React.cloneElement(children, {
      ...props,
      'data-slot': 'badge',
      'data-variant': variant,
      className: cn(badgeVariants({ variant }), className, children.props.className),
    } as React.Attributes & Record<string, unknown>)
  }

  return (
    <KumoBadge
      variant={BADGE_VARIANT_MAP[variant]}
      className={cn(
        'rounded-[3px] tracking-[0.01em]',
        variant === 'default' && 'bg-primary text-primary-foreground',
        variant === 'secondary' && 'bg-muted text-muted-foreground',
        variant === 'outline' && 'border-border bg-transparent text-muted-foreground',
        variant === 'destructive' && 'bg-destructive/10 text-destructive',
        className,
      )}
    >
      {children}
    </KumoBadge>
  )
}

export { Badge }
