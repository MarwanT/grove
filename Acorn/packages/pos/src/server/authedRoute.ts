import 'server-only'
import { NextRequest, NextResponse } from 'next/server'
import { isTransientAuthError } from '../core/auth/transientAuth'
import { z, type ZodType } from 'zod'
import { createServerSupabaseClient, createAdminClient } from './supabase'
import { getAcornPos } from './config'
import { fetchUserRole, roleSatisfies, roleOf, type AppRole, type RoleLookup } from '../core/auth/roles'
import type { AcornPosConfig } from '../core/config'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

export type AuthedHandler<TBody> = (ctx: {
  request:  NextRequest
  supabase: SupabaseClient
  user:     { id: string; email: string | null }
  body:     TBody
  /** Awaited dynamic segments (`[id]`, `[itemId]`, …). Empty for static routes. */
  params:   Record<string, string>
  /**
   * The caller's app role, resolved lazily and memoized for the request — routes that
   * don't care pay no query. Use it to shape a response (e.g. withholding cost fields
   * from a cashier) rather than to gate the route; gating is `opts.role`.
   */
  role:     () => Promise<AppRole | null>
  /** The host's ports (cost, stock), for the services that need them. */
  ports:    AcornPosConfig['ports']
}) => Promise<Response>

/** Next 16 hands dynamic route handlers their segments as a promise. */
type RouteContext = { params: Promise<Record<string, string>> }

/**
 * Standard wrapper for authenticated mutation routes.
 *
 * - Returns 401 if no session.
 * - Parses the request body with the supplied zod schema and returns
 *   400 with `{ error }` on failure. Pass `null` for bodyless routes
 *   (DELETE / empty POST) to skip body parsing entirely.
 * - Awaits the dynamic segments and hands them to the handler as
 *   `params` (empty object on static routes).
 * - `opts.invalidId`: when set, `params.id` must be a UUID; malformed
 *   ids get 400 with this message before any auth or body work (the
 *   URL itself is wrong, so nothing else is worth doing).
 * - On thrown errors, returns 500 with `{ error: message }`.
 *
 * Keeps the per-route handler free of auth boilerplate, JSON parsing,
 * and broad try/catch — those concerns now live here in one place.
 */
export function authedRoute<TBody = undefined>(
  schema: ZodType<TBody> | null,
  handler: AuthedHandler<TBody>,
  opts?: { invalidId?: string; role?: AppRole },
) {
  return async (request: NextRequest, context?: RouteContext) => {
    const params = context ? await context.params : {}

    if (opts?.invalidId && !z.string().uuid().safeParse(params.id).success) {
      return NextResponse.json({ error: opts.invalidId }, { status: 400 })
    }

    // Two clients, deliberately. The cookie client is the only thing that knows *who*
    // is calling, so it does the auth check. Data then goes through the service-role
    // client, which bypasses RLS — that is the point (see docs/rbac-2026-08-10.md): with
    // the browser cut off from the tables entirely, permissions are enforced here in
    // code rather than by policy.
    //
    // The corollary is a hazard: `auth.uid()` is NULL inside anything this client calls.
    // Never let an RPC derive the caller from the database; pass `user.id` explicitly
    // (as the day-close route does with `p_closed_by`).
    const auth = await createServerSupabaseClient()
    const { data: { user }, error: authErr } = await auth.auth.getUser()
    if (!user) {
      // A 401 tells the POS "signed out" — the sync path surfaces that verbatim and the
      // board's boot banner repeats it. When the Worker merely couldn't REACH Supabase,
      // that message is false for a validly signed-in cashier; a 503 lands in the client's
      // retryable class instead (the same distinction middleware.ts draws, via the same
      // helper).
      if (authErr && isTransientAuthError(authErr)) {
        return NextResponse.json({ error: 'Auth service unreachable — retrying.' }, { status: 503 })
      }
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const supabase = createAdminClient() as unknown as SupabaseClient

    // Resolved at most once per request, and only if something asks.
    let lookupPromise: Promise<RoleLookup> | undefined
    const lookup = () => (lookupPromise ??= fetchUserRole(supabase, user.id, getAcornPos().auth.rolesSource))
    const role = async () => roleOf(await lookup())

    // Gate BEFORE parsing the body: a caller who may not do this at all shouldn't get
    // validation feedback on a payload that was never going to be accepted.
    if (opts?.role) {
      const l = await lookup()
      // A failed lookup is not a permission decision. 503 (retryable) rather than 403,
      // so a transient blip doesn't tell an owner their account lost access.
      if (l.status === 'unavailable') {
        return NextResponse.json(
          { error: "Couldn't verify your permissions just now — please retry." },
          { status: 503 },
        )
      }
      if (!roleSatisfies(l.role, opts.role)) {
        return NextResponse.json(
          { error: `This action is restricted to ${opts.role}s.` },
          { status: 403 },
        )
      }
    }

    let body = undefined as TBody
    if (schema) {
      let json: unknown
      try {
        json = await request.json()
      } catch {
        return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
      }

      const parsed = schema.safeParse(json)
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') },
          { status: 400 },
        )
      }
      body = parsed.data
    }

    try {
      return await handler({
        request, supabase, params, body, role, ports: getAcornPos().ports,
        user: { id: user.id, email: user.email ?? null },
      })
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      // Honor typed service errors that carry an HTTP status hint (e.g.
      // PurchaseServiceError). Anything else is a 500.
      const status =
        typeof (e as { status?: unknown })?.status === 'number'
          ? (e as { status: number }).status
          : 500
      // Only genuine server errors reach the error log: 4xx service errors are expected
      // business rejections (stale-view conflicts, not-found) and would drown real 500s
      // in the Worker's error telemetry.
      if (status >= 500) console.error('[authedRoute]', request.nextUrl.pathname, message)
      return NextResponse.json({ error: message }, { status })
    }
  }
}
