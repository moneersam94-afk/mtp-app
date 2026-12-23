'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const KEY = 'casino-sound';
const GAIN = 0.04;

type AudioWindow = typeof globalThis & {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
};

/**
 * Soft tones made with Web Audio, no files. Off until the player turns it on; the choice is
 * kept in localStorage. Anything missing in the browser means silence, never an error.
 */
export function useCasinoSound() {
  const [on, setOn] = useState(false);
  const context = useRef<AudioContext | null>(null);

  useEffect(() => {
    try {
      // Reading the saved choice after the first paint keeps the server and client markup equal.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOn(localStorage.getItem(KEY) === 'on');
    } catch {
      /* storage blocked: stay off */
    }
  }, []);

  const tone = useCallback((frequency: number, after: number, seconds: number) => {
    const audio = context.current;
    if (!audio) return;
    try {
      const at = audio.currentTime + after;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(GAIN, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(at);
      oscillator.stop(at + seconds);
    } catch {
      /* silent */
    }
  }, []);

  // Made on a click, which is the gesture browsers want before they play sound.
  const ensure = useCallback(() => {
    if (!context.current) {
      try {
        const Audio =
          (globalThis as AudioWindow).AudioContext ??
          (globalThis as AudioWindow).webkitAudioContext;
        if (Audio) context.current = new Audio();
      } catch {
        context.current = null;
      }
    }
    void context.current?.resume?.().catch(() => undefined);
  }, []);

  const toggle = useCallback(() => {
    const next = !on;
    if (next) ensure();
    try {
      localStorage.setItem(KEY, next ? 'on' : 'off');
    } catch {
      /* not saved */
    }
    setOn(next);
  }, [on, ensure]);

  return {
    on,
    toggle,
    /** Call on the play click: a choice saved as on gets its sound after a reload too. */
    prime: () => {
      if (on) ensure();
    },
    /** One soft tick when a reveal begins. */
    start: () => {
      if (on) tone(660, 0, 0.08);
    },
    /** Two rising notes for a win, one low note otherwise. */
    end: (won: boolean) => {
      if (!on) return;
      if (won) {
        tone(523, 0, 0.12);
        tone(784, 0.12, 0.15);
      } else tone(196, 0, 0.15);
    },
  };
}
