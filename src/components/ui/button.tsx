'use client';

import type { VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

import { buttonStyles } from './button-styles';

type Props = ComponentProps<'button'> &
  VariantProps<typeof buttonStyles> & {
    /** Shows that the action is running and blocks a second press. */
    busy?: boolean;
  };

export function Button({ variant, size, busy = false, className, onClick, ...props }: Props) {
  return (
    <button
      type="button"
      {...props}
      // Not "disabled": the button must keep keyboard focus while it works.
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
      className={cn(buttonStyles({ variant, size }), className)}
    >
      {busy && (
        <LoaderCircle aria-hidden="true" className="size-5 shrink-0 motion-safe:animate-spin" />
      )}
      {props.children}
    </button>
  );
}
