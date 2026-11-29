/** Closed unless the environment is known and is not production. */
export function isDesignPageAvailable(appEnv: string | undefined): boolean {
  return appEnv === 'local' || appEnv === 'staging';
}
