'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef } from 'react';

import type { Locale } from '@/i18n/routing';

type TurnstileApi = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      language: string;
      theme: 'auto';
      size: 'flexible';
      appearance: 'interaction-only';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Cloudflare Turnstile, the check that a person is signing in. It stays hidden unless
 * Cloudflare needs the person to do something. Each answer is good for one request: after
 * every use the parent changes `round`, and a new answer is fetched.
 */
export function Turnstile({
  siteKey,
  action,
  locale,
  round,
  onToken,
}: {
  siteKey: string;
  /** Shown in Cloudflare's dashboard: which form asked. */
  action: string;
  locale: Locale;
  round: number;
  onToken: (token: string | null) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const callback = useRef(onToken);

  useEffect(() => {
    callback.current = onToken;
  }, [onToken]);

  const render = useCallback(() => {
    const turnstile = window.turnstile;
    const parent = container.current;
    if (!turnstile || !parent || widget.current) return;
    widget.current = turnstile.render(parent, {
      sitekey: siteKey,
      action,
      language: locale,
      theme: 'auto',
      size: 'flexible',
      appearance: 'interaction-only',
      callback: (token) => callback.current(token),
      'expired-callback': () => callback.current(null),
      'error-callback': () => callback.current(null),
    });
  }, [siteKey, action, locale]);

  // The script may already be there from an earlier page.
  useEffect(() => {
    if (window.turnstile) render();
    return () => {
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [render]);

  // A new round: the last answer was used.
  const firstRound = useRef(round);
  useEffect(() => {
    if (round === firstRound.current || !widget.current) return;
    callback.current(null);
    window.turnstile?.reset(widget.current);
  }, [round]);

  return (
    <>
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={render}
      />
      <div ref={container} data-testid="turnstile" />
    </>
  );
}
