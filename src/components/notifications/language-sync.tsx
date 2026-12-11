'use client';

import { useLocale } from 'next-intl';
import { useEffect } from 'react';

import { supabaseBrowser } from '@/lib/supabase/browser';

const SAVED_KEY = 'mtp-language-saved';

function readSaved(): string | null {
  try {
    return window.localStorage.getItem(SAVED_KEY);
  } catch {
    return null;
  }
}

/**
 * Saves the language the account reads the app in, so email and push (tasks 1.10b and
 * 1.10c) speak it too. Written once per account and language, not on every page.
 */
export function LanguageSync({ userId }: { userId: string }) {
  const locale = useLocale();

  useEffect(() => {
    const mark = `${userId}:${locale}`;
    if (readSaved() === mark) return;
    void supabaseBrowser()
      .rpc('set_my_language', { p_language: locale })
      .then(({ error }) => {
        if (error) return;
        try {
          window.localStorage.setItem(SAVED_KEY, mark);
        } catch {
          // Without storage it is simply saved again next time.
        }
      });
  }, [userId, locale]);

  return null;
}
