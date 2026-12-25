'use client';

import type { VariantProps } from 'class-variance-authority';
import { Check, LoaderCircle } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

import { buttonStyles } from './button-styles';

type Props = ComponentProps<'button'> &
  VariantProps<typeof buttonStyles> & {
    /** Shows that the action is running and blocks a second press. */
    busy?: boolean;
    /** Shows that the server confirmed the action, while the next screen opens. */
    done?: boolean;
  };

export function Button({
  variant,
  size,
  busy = false,
  done = false,
  className,
  onClick,
  ...props
}: Props) {
  const held = busy || done;
  return (
    <button
      type="button"
      {...props}
      // Not "disabled": the button must keep keyboard focus while it works.
      aria-disabled={held || undefined}
      aria-busy={(busy && !done) || undefined}
      data-done={done || undefined}
      onClick={(event) => {
        if (held) event.preventDefault();
        else onClick?.(event);
      }}
      className={cn(buttonStyles({ variant, size }), className)}
    >
      {done ? (
        <Check aria-hidden="true" className="size-5 shrink-0" />
      ) : (
        busy && (
          <LoaderCircle aria-hidden="true" className="size-5 shrink-0 motion-safe:animate-spin" />
        )
      )}
      {props.children}
    </button>
  );
}
