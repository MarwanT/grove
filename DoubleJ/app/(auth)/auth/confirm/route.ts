import { redirect } from 'next/navigation'
import type { NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createServerSupabaseClient } from '@/lib/supabase-server'

/**
 * Callback for emailed auth links (password recovery today; invites and email
 * confirmation use the same shape).
 *
 * Why this route exists at all: Supabase's own `/auth/v1/verify` endpoint hands the
 * session back in the URL **fragment**, which is never sent to a server — so the
 * middleware sees no session, bounces to /login, and the fragment is discarded. This
 * route takes the `token_hash` from the query string instead and calls `verifyOtp`
 * server-side, which writes the session as a cookie the middleware can actually read.
 *
 * It also has to be `verifyOtp` rather than `exchangeCodeForSession`: PKCE needs a
 * code verifier stored by the browser that *started* the flow, and a reset triggered
 * from the Supabase dashboard has no such browser. `verifyOtp` carries no verifier, so
 * one code path serves both dashboard-initiated and self-service resets.
 *
 * Paired with a recovery email template of:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null
  const next = searchParams.get('next') ?? '/reset-password'

  // `next` comes off the URL, so it is attacker-controllable. Only ever follow a
  // same-site path — note `//evil.com` is protocol-relative and would leave the site.
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/reset-password'

  if (!tokenHash || !type) redirect('/login?error=invalid_link')

  // MUST be the cookie client: verifyOtp's whole purpose here is writing the session
  // as a cookie the middleware can read. A service-role client has no cookies to write
  // to, so the reset link would verify and then land the user right back on /login.
  const supabase = await createServerSupabaseClient()
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })

  redirect(error ? '/login?error=expired_link' : safeNext)
}
