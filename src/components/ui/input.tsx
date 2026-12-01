import * as React from 'react'
import { Input as KumoInput } from '@cloudflare/kumo/components/input'
import { cn } from '@/lib/utils'

export interface InputProps
  extends Omit<React.ComponentProps<'input'>, 'size'> {
  inputSize?: 'xs' | 'sm' | 'base' | 'lg'
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, type, inputSize = 'base', placeholder, ...props },
  ref,
) {
  const ariaLabel =
    props['aria-label'] ??
    (props['aria-labelledby'] ? undefined : placeholder ?? '输入内容')

  return (
    <KumoInput
      ref={ref}
      type={type}
      size={inputSize}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={cn('w-full min-w-0', className)}
      {...props}
    />
  )
})

export { Input }
