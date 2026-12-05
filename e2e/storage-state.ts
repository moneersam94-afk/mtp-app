/** Where the shared signed-in session is kept between the setup project and the tests. */
export const STORAGE_STATE = 'e2e/.auth/user.json';

/**
 * An owner with an authenticator, signed in with both factors. Only the Apple audit uses it
 * (scripts/apple-audit.mjs), to check the admin screens; the admin tests sign in their own.
 */
export const ADMIN_STORAGE_STATE = 'e2e/.auth/admin.json';
