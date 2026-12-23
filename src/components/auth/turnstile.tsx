'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { preload } from 'react-dom';

import { Button } from '@/components/ui/button';
import type { Locale } from '@/i18n/routing';
import { authMark } from '@/lib/auth/timing';

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// Leave time for transit and Siteverify within Cloudflare's 300-second lifetime.
const FRESH_MS = 270_000;
type State = 'checking' | 'interactive' | 'ready' | 'expired' | 'error' | 'timeout';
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
      retry: 'never';
      'refresh-expired': 'never';
      'refresh-timeout': 'never';
      callback: (token: string) => void;
      'before-interactive-callback': () => void;
      'timeout-callback': () => void;
      'expired-callback': () => void;
      'error-callback': () => boolean;
    },
  ): string;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

// A failed network load must be replaceable on retry. Share one in-flight script across forms.
let script: HTMLScriptElement | undefined;
function loadScript() {
  if (!script) {
    script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    document.head.append(script);
  }
  return script;
}

export function useCaptcha(siteKey: string, locale: Locale, action: string | null) {
  const t = useTranslations('auth.check');
  const container = useRef<HTMLDivElement>(null);
  const answer = useRef<{ token: string; until: number; action: string } | null>(null);
  const [state, setState] = useState<State>('checking');
  const [round, setRound] = useState(0);
  if (action) preload(SCRIPT, { as: 'script' });

  function retry() {
    answer.current = null;
    setState('checking');
    setRound((n) => n + 1);
  }

  useEffect(() => {
    const parent = container.current;
    if (!action || !parent) return;
    let live = true;
    let id: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let deadline: number;
    const source = window.turnstile ? undefined : loadScript();

    function end(reason: 'expired' | 'timeout' | 'error') {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      answer.current = null;
      authMark('captcha-' + reason);
      setState(reason);
      if (source && !window.turnstile && source === script) {
        source.remove();
        script = undefined;
      }
      if (reason === 'expired') setRound((n) => n + 1);
    }
    function arm(ms: number) {
      clearTimeout(timer);
      deadline = Date.now() + ms;
      timer = setTimeout(check, ms);
    }
    function check() {
      if (!live) return;
      const remaining = deadline - Date.now();
      if (remaining <= 0) end(answer.current ? 'expired' : 'timeout');
      else {
        clearTimeout(timer);
        timer = setTimeout(check, remaining);
      }
    }
    function failed() {
      end('error');
      return true;
    }
    function render() {
      if (!live || !parent || !action) return;
      if (!window.turnstile) {
        failed();
        return;
      }
      try {
        authMark('captcha-render');
        id = window.turnstile.render(parent, {
          sitekey: siteKey,
          action,
          language: locale,
          theme: 'auto',
          size: 'flexible',
          appearance: 'interaction-only',
          retry: 'never',
          'refresh-expired': 'never',
          'refresh-timeout': 'never',
          callback(token) {
            if (!live) return;
            if (!token) {
              failed();
              return;
            }
            arm(FRESH_MS);
            answer.current = { token, until: deadline, action };
            authMark('captcha-ready');
            setState('ready');
          },
          'before-interactive-callback'() {
            if (!live) return;
            arm(90_000);
            setState('interactive');
          },
          'expired-callback': () => end('expired'),
          'timeout-callback': () => end('timeout'),
          'error-callback': failed,
        });
      } catch {
        failed();
      }
    }
    arm(20_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    if (source) {
      source.addEventListener('load', render);
      source.addEventListener('error', failed);
    } else render();
    return () => {
      live = false;
      answer.current = null;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      source?.removeEventListener('load', render);
      source?.removeEventListener('error', failed);
      if (id !== undefined) window.turnstile?.remove(id);
      setState('checking');
    };
  }, [siteKey, action, locale, round]);

  // Check the wall clock again after app suspension.
  function take(): string | undefined {
    const value = answer.current;
    if (!action || !value || value.action !== action) return;
    retry();
    if (Date.now() < value.until) return value.token;
    authMark('captcha-expired');
    return undefined;
  }
  const failed = state === 'error' || state === 'timeout';
  return {
    ready: Boolean(action) && state === 'ready',
    take,
    widget: action && (
      <div className="empty:hidden" data-testid="turnstile">
        <div ref={container} hidden={failed} />
        {/* 24px with text or empty, so the form never moves when the check finishes: the
            Arabic font's line (23.25px) is taller than text-sm's 20px. */}
        <p
          role="status"
          className="flex min-h-6 items-center justify-center text-center text-sm text-muted-foreground"
        >
          {state !== 'ready' && t(state)}
        </p>
        {failed && (
          <Button variant="plain" data-testid="captcha-retry" onClick={retry}>
            {t('retry')}
          </Button>
        )}
      </div>
    ),
  };
}
