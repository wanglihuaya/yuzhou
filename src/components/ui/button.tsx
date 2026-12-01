import * as React from 'react'
import {
  Button as KumoButton,
  buttonVariants as kumoButtonVariants,
} from '@cloudflare/kumo/components/button'
import { cn } from '@/lib/utils'

type LegacyVariant =
  | 'default'
  | 'outline'
  | 'secondary'
  | 'ghost'
  | 'destructive'
  | 'link'

type LegacySize =
  | 'default'
  | 'xs'
  | 'sm'
  | 'lg'
  | 'icon'
  | 'icon-xs'
  | 'icon-sm'
  | 'icon-lg'

const VARIANT_MAP = {
  default: 'primary',
  outline: 'outline',
  secondary: 'secondary',
  ghost: 'ghost',
  destructive: 'destructive',
  link: 'ghost',
} as const

const SIZE_MAP = {
  default: { size: 'base', shape: 'base' },
  xs: { size: 'xs', shape: 'base' },
  sm: { size: 'sm', shape: 'base' },
  lg: { size: 'lg', shape: 'base' },
  icon: { size: 'base', shape: 'square' },
  'icon-xs': { size: 'xs', shape: 'square' },
  'icon-sm': { size: 'sm', shape: 'square' },
  'icon-lg': { size: 'lg', shape: 'square' },
} as const

export function buttonVariants({
  variant = 'default',
  size = 'default',
  className,
}: {
  variant?: LegacyVariant
  size?: LegacySize
  className?: string
} = {}) {
  const mappedVariant = VARIANT_MAP[variant]
  const mapped = SIZE_MAP[size]
  return cn(
    kumoButtonVariants({
      variant: mappedVariant,
      size: mapped.size,
      shape: mapped.shape,
    }),
    variant === 'link' && 'text-primary shadow-none underline-offset-4 hover:underline',
    className,
  )
}

export interface ButtonProps extends React.ComponentProps<'button'> {
  variant?: LegacyVariant
  size?: LegacySize
  asChild?: boolean
  loading?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      className,
      variant = 'default',
      size = 'default',
      asChild = false,
      children,
      ...props
    },
    ref,
  ) {
    const mappedVariant = VARIANT_MAP[variant]
    const mapped = SIZE_MAP[size]

    if (asChild && React.isValidElement<{ className?: string }>(children)) {
      return React.cloneElement(children, {
        ...props,
        'data-slot': 'button',
        'data-variant': variant,
        'data-size': size,
        className: cn(
          buttonVariants({ variant, size }),
          className,
          children.props.className,
        ),
      } as React.Attributes & Record<string, unknown>)
    }

    const buttonClassName = cn(
      variant === 'link' &&
        'text-primary shadow-none underline-offset-4 hover:underline',
      className,
    )

    if (mapped.shape === 'square') {
      return (
        <KumoButton
          ref={ref}
          variant={mappedVariant}
          size={mapped.size}
          shape="square"
          aria-label={props['aria-label'] ?? props.title ?? '操作'}
          className={buttonClassName}
          {...props}
        >
          {children}
        </KumoButton>
      )
    }

    return (
      <KumoButton
        ref={ref}
        variant={mappedVariant}
        size={mapped.size}
        shape="base"
        className={buttonClassName}
        {...props}
      >
        {children}
      </KumoButton>
    )
  },
)

export { Button }
