import { cva } from 'class-variance-authority';

// Separate from the interactive button, so that links can share it on the server.
export const buttonStyles = cva(
  'pressable inline-flex items-center justify-center gap-2 rounded-lg px-5 py-2 text-center text-base font-semibold disabled:opacity-50',
  {
    variants: {
      variant: {
        /** The one likely action of a screen: one, at most two. */
        primary: 'bg-primary text-primary-foreground',
        secondary: 'bg-muted text-foreground',
        plain: 'text-foreground underline underline-offset-4 hover:bg-muted',
        /** Never the default action of a dialog. */
        destructive: 'bg-destructive text-destructive-foreground',
      },
      size: {
        default: 'min-h-11',
        large: 'min-h-13 w-full',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);
