/** Local User Timing only. Callers pass fixed phase names, never request data. */
export function authMark(name: string) {
  performance.mark('auth:' + name);
}

/** Server component preparation only. Browser navigation timing also includes transit and proxy work. */
export function pageTimer() {
  const start = performance.now();
  return () => Math.round(performance.now() - start);
}
