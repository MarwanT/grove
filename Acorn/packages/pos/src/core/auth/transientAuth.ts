/**
 * True when a `supabase.auth.getUser()` error is a TRANSIENT reachability failure — the server
 * couldn't reach Supabase Auth — rather than a definitive auth failure (a genuinely logged-out or
 * invalid session).
 *
 * Both the middleware guard and AppShell use this to FAIL OPEN when Supabase is momentarily
 * unreachable: keep the existing session cookie and render, instead of bouncing to /login. This
 * is a deliberate choice for the two-baker trust model, and it is not an online-attacker bypass:
 *   - a bad/expired/missing cookie yields an AuthApiError / AuthSessionMissingError (status
 *     400/401/403, messages like "invalid JWT" / "Auth session missing!") — none of which match
 *     here — so an attacker can't forge a "transient" and slip past; and
 *   - AppShell and every /api route independently re-check auth, so a fail-open here never exposes
 *     protected pages or data on its own.
 * AuthRetryableFetchError also covers retryable HTTP (429/5xx), which we accept as transient.
 * Real client-offline navigations are served by the service-worker cache and never reach here.
 */
export function isTransientAuthError(error: unknown): boolean {
  if (!error) return false
  const e = error as { name?: string; status?: number; message?: string }
  return e.name === 'AuthRetryableFetchError'
    || e.status === 0
    || /fetch failed|network|ENOTFOUND|ECONNREFUSED|timeout|getaddrinfo/i.test(e.message ?? '')
}
