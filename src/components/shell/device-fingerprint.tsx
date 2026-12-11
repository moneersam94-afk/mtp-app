'use client';

import { useEffect } from 'react';

import {
  FINGERPRINT_COOKIE,
  FINGERPRINT_COOKIE_MAX_AGE,
  fingerprintSource,
  readFingerprint,
  toHex,
} from '@/lib/devices';

type NavigatorExtras = Navigator & {
  deviceMemory?: number;
  userAgentData?: { platform?: string };
};

/**
 * Writes the browser's light fingerprint into a cookie, for the server to record with the
 * sign-in (task 1.9d). Only general traits of the browser, hashed: nothing that names a
 * person, and nothing is sent anywhere by this component. Renders nothing.
 */
export function DeviceFingerprint() {
  useEffect(() => {
    const nav = navigator as NavigatorExtras;
    const source = fingerprintSource({
      screen: `${screen.width}x${screen.height}`,
      colorDepth: screen.colorDepth,
      pixelRatio: window.devicePixelRatio,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      languages: navigator.languages ?? [navigator.language],
      platform: nav.userAgentData?.platform ?? navigator.platform,
      cores: navigator.hardwareConcurrency ?? 0,
      memory: nav.deviceMemory ?? 0,
      touchPoints: navigator.maxTouchPoints ?? 0,
    });
    let cancelled = false;
    void crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)).then((digest) => {
      const value = toHex(digest);
      const current = document.cookie
        .split('; ')
        .find((part) => part.startsWith(`${FINGERPRINT_COOKIE}=`))
        ?.slice(FINGERPRINT_COOKIE.length + 1);
      if (cancelled || readFingerprint(current) === value) return;
      const secure = location.protocol === 'https:' ? '; secure' : '';
      document.cookie = `${FINGERPRINT_COOKIE}=${value}; path=/; max-age=${FINGERPRINT_COOKIE_MAX_AGE}; samesite=lax${secure}`;
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
