'use client';

import { Check, Share2 } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

/**
 * Opens the phone's share sheet with the invitation message and link. Where the browser has
 * no share sheet, the message and link are copied instead, and the button says so.
 */
export function ShareInvite({
  url,
  message,
  label,
  copied,
}: {
  url: string;
  message: string;
  label: string;
  copied: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <Button
      className="w-full"
      onClick={async () => {
        if (typeof navigator.share === 'function') {
          try {
            await navigator.share({ text: message, url });
            return;
          } catch (error) {
            // Closing the sheet is the person's choice, not a failure.
            if (error instanceof DOMException && error.name === 'AbortError') return;
          }
        }
        await navigator.clipboard.writeText(`${message}\n${url}`);
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    >
      {done ? (
        <Check aria-hidden="true" className="size-5" />
      ) : (
        <Share2 aria-hidden="true" className="size-5" />
      )}
      <span aria-live="polite">{done ? copied : label}</span>
    </Button>
  );
}
