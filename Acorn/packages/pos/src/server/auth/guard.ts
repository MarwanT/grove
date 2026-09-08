import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createServerSupabaseClient, createAdminClient } from '../supabase'
import { getAcornPos } from '../config'
import { fetchUserRole, roleSatisfies, roleOf, type AppRole, type RoleLookup } from '../../core/auth/roles'

/**
 * Role guards for Server Components. The API-route equivalent is `authedRoute`'s
 * `role` option — see docs/rbac-2026-08-10.md.
 *
 * Both clients are needed: only the cookie client knows *who* is asking, and only the
 * service-role client can read `profiles` now that the blanket policy is gone (step 5).
 *
 * Wrapped in React's `cache` so one render resolves it once. Without that, a guarded
 * page costs four round trips — AppShell resolves the role for the nav, then the page's
 * own guard resolves it again, each doing getUser() plus a profiles query.
 */
export const currentRoleLookup = cache(async (): Promise<RoleLookup> => {
  const auth = await createServerSupabaseClient()
  const { data: { user } } = await auth.auth.getUser()
  // No user is a real answer (signed out / offline), not a failed lookup.
  if (!user) return { status: 'resolved', role: null }
  return fetchUserRole(createAdminClient(), user.id, getAcornPos().auth.rolesSource)
})

/** The plain role, treating an unavailable lookup as "no role". Use for display. */
export const currentRole = async (): Promise<AppRole | null> => roleOf(await currentRoleLookup())

/**
 * Send anyone below `required` back to the host's home path.
 *
 * A redirect rather than a 403 page: these are navigational surfaces, and a cashier
 * landing on "forbidden" for a link they can see is worse UX than simply not having the
 * link. The nav hides them too — this is the enforcement behind that.
 *
 * A *failed* lookup throws instead of redirecting. Both outcomes deny access, but a
 * redirect would tell an owner "you don't have permission" when the truth is "we
 * couldn't check" — they'd see Settings vanish and assume their account changed.
 *
 * Guards the *page*, not the data. Cost fields a cashier legitimately reaches (a bake
 * they helped with) are withheld at the query, not hidden by a redirect.
 */
export async function requireRole(required: AppRole): Promise<void> {
  const lookup = await currentRoleLookup()
  if (lookup.status === 'unavailable') {
    throw new Error(
      "Couldn't verify your permissions just now — this is a temporary problem, not a " +
      'change to your account. Please retry in a moment.',
    )
  }
  if (!roleSatisfies(lookup.role, required)) redirect(getAcornPos().paths.home)
}

/** Convenience for the many owner-only settings/finance pages. */
export const requireOwner = () => requireRole('owner')
