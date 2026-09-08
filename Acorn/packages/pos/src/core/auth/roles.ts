/**
 * Application roles. Distinct from `auth.role()` in Postgres, which is the database
 * role from the JWT and is `'authenticated'` for every logged-in user — that is the
 * thing the old blanket RLS policy checked, and the reason it granted everyone
 * everything.
 *
 * See docs/rbac-2026-08-10.md.
 */
export type AppRole = 'owner' | 'cashier'

/**
 * Higher rank satisfies a lower requirement: an owner can do anything a cashier can.
 * Add a role here and every gate keeps working.
 */
const RANK: Record<AppRole, number> = { cashier: 1, owner: 2 }

export function roleSatisfies(actual: AppRole | null, required: AppRole): boolean {
  if (!actual) return false
  return RANK[actual] >= RANK[required]
}

/**
 * Resolving a role has three outcomes, and collapsing them loses the one that matters.
 *
 *  - `resolved` with a role — normal.
 *  - `resolved` with `null`  — signed in but no profile row. A real answer: deny.
 *  - `unavailable`           — the lookup itself failed. NOT an answer.
 *
 * Both non-role cases must deny access, but they must not *look* the same. Reporting a
 * failed lookup as "you are not an owner" silently demotes an owner on a transient
 * blip: Settings disappears, pages redirect, and nothing says why. Callers surface
 * `unavailable` as an error ("couldn't verify your permissions") rather than as a
 * permission decision.
 */
export type RoleLookup =
  | { status: 'resolved'; role: AppRole | null }
  | { status: 'unavailable'; reason: string }

import { DEFAULT_ROLES_SOURCE, type RolesSource } from '../config'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = any

export async function fetchUserRole(sb: SB, userId: string, source: RolesSource = DEFAULT_ROLES_SOURCE): Promise<RoleLookup> {
  const { data, error } = await sb.from(source.table).select(source.roleColumn).eq(source.idColumn, userId).maybeSingle()
  if (error) {
    console.error('[roles] role lookup failed:', error.message)
    return { status: 'unavailable', reason: error.message }
  }
  return { status: 'resolved', role: ((data as Record<string, unknown> | null)?.[source.roleColumn] as AppRole | undefined) ?? null }
}

/** The role if it resolved, else null — for callers that only need "can they?". */
export const roleOf = (lookup: RoleLookup): AppRole | null =>
  lookup.status === 'resolved' ? lookup.role : null
