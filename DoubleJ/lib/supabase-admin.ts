import { createClient } from '@supabase/supabase-js'
import type { Database } from '@acorn/pos/core/types'

/**
 * Service-role Supabase client. Unused until RBAC step 4 — see docs/rbac-2026-08-10.md.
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
 * on any path that uses this client.
 *
 * Server-only: the key must never reach a browser bundle.
 */
export function createAdminClient() {
  if (typeof window !== 'undefined') {
    throw new Error('createAdminClient() is server-only — never import it from a client component.')
  }

  const key = process.env.SUPABASE_SECRET_KEY
  if (!key) {
    throw new Error(
      'SUPABASE_SECRET_KEY is not set. It lives in .env.local for the Python scripts, but ' +
      'the Worker needs it set via `wrangler secret put SUPABASE_SECRET_KEY`, and local ' +
      'production builds need it in .env.production.',
    )
  }

  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    // No cookies, no session: this client is never "a user".
    auth: { persistSession: false, autoRefreshToken: false },
  })
}
