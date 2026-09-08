import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import type { Database } from '../core/types'

type CookieToSet = { name: string; value: string; options: Record<string, unknown> }

/**
 * The cookie-backed server client: the only client that knows WHO is asking. Used for
 * `auth.getUser()`, `verifyOtp`, `signOut` — never for data (see `createAdminClient`).
 */
export async function createServerSupabaseClient() {
  const cookieStore = await cookies()
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll(cookiesToSet: CookieToSet[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              cookieStore.set(name, value, options as any)
            )
          } catch { /* Server Component — cookies set in middleware */ }
        },
      },
    }
  )
}

/**
 * Service-role Supabase client — every data read and write goes through it.
 *
 * Read this before reaching for it. This client **bypasses RLS entirely** and makes
 * `auth.uid()` return null inside every function it calls. So anything that asks the
 * database who the caller is silently stops working:
 *
 *   - a policy like `using (is_owner())` is skipped, not failed — it fails *open*
 *   - `close_day` would record `closed_by = null` for every close
 *
 * Neither raises an error. Pass the user id explicitly as a parameter, and enforce
 * roles in TypeScript (`authedRoute`'s `role` option) rather than leaning on a policy,
 * on any path that uses this client. Server-only: the key must never reach a browser.
 */
export function createAdminClient() {
  if (typeof window !== 'undefined') {
    throw new Error('createAdminClient() is server-only — never import it from a client component.')
  }

  const key = process.env.SUPABASE_SECRET_KEY
  if (!key) {
    throw new Error(
      'SUPABASE_SECRET_KEY is not set. Per environment it lives in .env.development / ' +
      '.env.production; `npm run preview` reads .dev.vars; the deployed Worker needs ' +
      '`wrangler secret put SUPABASE_SECRET_KEY`.',
    )
  }

  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    // No cookies, no session: this client is never "a user".
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
