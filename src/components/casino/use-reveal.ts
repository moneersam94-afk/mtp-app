'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Ease-out cubic: fast at first, then settling. The same curve every round. */
export const easeOut = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * One reveal at a time. The result is already known (the database returned it); this only
 * plays the time toward it. With reduced motion, or no time, `onDone` runs at once.
 */
export function useReveal() {
  const [state, setState] = useState({ running: false, elapsed: 0, duration: 0 });
  const frame = useRef<number | null>(null);
  const done = useRef<(() => void) | null>(null);

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  const finish = useCallback(() => {
    stop();
    const callback = done.current;
    done.current = null;
    setState((s) => ({ ...s, running: false, elapsed: s.duration }));
    callback?.();
  }, [stop]);

  const start = useCallback(
    (duration: number, onDone: () => void) => {
      if (reducedMotion() || duration <= 0) {
        onDone();
        return;
      }
      stop();
      done.current = onDone;
      const began = performance.now();
      setState({ running: true, elapsed: 0, duration });
      const step = (now: number) => {
        const elapsed = now - began;
        if (elapsed >= duration) return finish();
        setState({ running: true, elapsed, duration });
        frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    },
    [finish, stop],
  );

  useEffect(
    () => () => {
      stop();
      done.current = null;
    },
    [stop],
  );

  const progress = state.running ? easeOut(state.elapsed / state.duration) : 1;
  return {
    running: state.running,
    elapsed: state.elapsed,
    progress,
    start,
    /** Jumps to the end: the same result, shown at once. */
    skip: () => {
      if (done.current) finish();
    },
  };
}
