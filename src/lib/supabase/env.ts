/**
 * The public Supabase settings. Next.js writes NEXT_PUBLIC_* values into the code at build
 * time, and next.config.ts has already checked them with src/env/schema.ts, so they are
 * present and valid here.
 */
export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
export const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
export const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || undefined;
