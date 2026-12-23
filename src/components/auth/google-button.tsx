'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { Locale } from '@/i18n/routing';

type CredentialResponse = { credential: string };

type GoogleIdentity = {
  accounts: {
    id: {
      initialize(options: {
        client_id: string;
        callback: (response: CredentialResponse) => void;
        nonce: string;
        ux_mode: 'popup';
        use_fedcm_for_button: boolean;
        itp_support: boolean;
      }): void;
      renderButton(
        parent: HTMLElement,
        options:
          | {
              type: 'standard';
              theme: 'outline' | 'filled_black';
              size: 'large';
              text: 'continue_with';
              shape: 'pill';
              width: number;
              locale: string;
            }
          | {
              type: 'icon';
              theme: 'outline' | 'filled_black';
              size: 'large';
              shape: 'circle';
              locale: string;
            },
      ): void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

/**
 * A random value tied to this one sign-in. Google puts its SHA-256 into the token it signs,
 * and Supabase Auth checks that the token carries the hash of the value we send with it,
 * so a token taken from another page cannot be replayed here.
 */
async function newNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const hashed = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return { raw, hashed };
}

/**
 * Google's own button (Google Identity Services), on our page and our domain. Signing in
 * never leaves the site and never shows a supabase.co address.
 */
export function GoogleButton({
  clientId,
  locale,
  loadingText,
  onCredential,
  compact = false,
}: {
  clientId: string;
  locale: Locale;
  loadingText: string;
  onCredential: (credential: string, nonce: string) => void;
  /** Google's round icon button, for a row of other ways in. */
  compact?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    callback.current = onCredential;
  }, [onCredential]);

  const render = useCallback(async () => {
    const google = window.google;
    const parent = container.current;
    if (!google || !parent) return;
    const nonce = await newNonce();
    google.accounts.id.initialize({
      client_id: clientId,
      callback: ({ credential }) => callback.current(credential, nonce.raw),
      nonce: nonce.hashed,
      ux_mode: 'popup',
      use_fedcm_for_button: true,
      itp_support: true,
    });
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = dark ? 'filled_black' : 'outline';
    google.accounts.id.renderButton(
      parent,
      compact
        ? { type: 'icon', theme, size: 'large', shape: 'circle', locale }
        : {
            type: 'standard',
            theme,
            size: 'large',
            text: 'continue_with',
            shape: 'pill',
            // Google accepts 200 to 400 pixels.
            width: Math.min(400, Math.max(200, Math.floor(parent.clientWidth))),
            locale,
          },
    );
    setReady(true);
  }, [clientId, locale, compact]);

  // The script may already be there from an earlier visit to this page.
  useEffect(() => {
    if (window.google) void render();
  }, [render]);

  if (compact) {
    return (
      <div className="relative flex size-11 items-center justify-center">
        <Script src="https://accounts.google.com/gsi/client" onReady={() => void render()} />
        {!ready && (
          <span
            role="status"
            className="motion-safe:animate-pulse absolute inset-0 rounded-full bg-muted"
          >
            <span className="sr-only">{loadingText}</span>
          </span>
        )}
        <div ref={container} className="flex justify-center" data-testid="google-button" />
      </div>
    );
  }

  return (
    <div className="flex min-h-11 flex-col items-center justify-center">
      <Script src="https://accounts.google.com/gsi/client" onReady={() => void render()} />
      {!ready && <p className="text-sm text-muted-foreground">{loadingText}</p>}
      <div ref={container} className="flex w-full justify-center" data-testid="google-button" />
    </div>
  );
}
