import { describe, it, expect, vi } from 'vitest'
import { roleSatisfies, fetchUserRole, roleOf } from './roles'

describe('roleSatisfies', () => {
  it('lets an owner do anything a cashier can', () => {
    expect(roleSatisfies('owner', 'cashier')).toBe(true)
    expect(roleSatisfies('owner', 'owner')).toBe(true)
  })

  it('does not let a cashier do owner things', () => {
    expect(roleSatisfies('cashier', 'owner')).toBe(false)
  })

  it('lets a cashier do cashier things', () => {
    expect(roleSatisfies('cashier', 'cashier')).toBe(true)
  })

  // The important one: no role must never read as permission.
  it('denies when the role is unknown', () => {
    expect(roleSatisfies(null, 'cashier')).toBe(false)
    expect(roleSatisfies(null, 'owner')).toBe(false)
  })
})

/** Minimal stub of the supabase query chain `fetchUserRole` walks. */
const stubClient = (result: { data?: { role: string } | null; error?: { message: string } }) => ({
  from: () => ({
    select: () => ({
      eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null, ...result }) }),
    }),
  }),
})

describe('fetchUserRole', () => {
  it('reads the host-configured table and columns (RolesSource)', async () => {
    const calls: unknown[] = []
    const sb = { from: (t: string) => { calls.push(t); return { select: (c: string) => { calls.push(c); return {
      eq: (col: string, v: string) => { calls.push(col, v); return { maybeSingle: () => Promise.resolve({ data: { app_role: 'owner' }, error: null }) } },
    } } } } }
    expect(await fetchUserRole(sb, 'u1', { table: 'staff', idColumn: 'user_id', roleColumn: 'app_role' }))
      .toEqual({ status: 'resolved', role: 'owner' })
    expect(calls).toEqual(['staff', 'app_role', 'user_id', 'u1'])
  })

  it('resolves the stored role', async () => {
    expect(await fetchUserRole(stubClient({ data: { role: 'owner' } }), 'u1'))
      .toEqual({ status: 'resolved', role: 'owner' })
  })

  // Signed in with no profile row is a real answer — deny — not a failure.
  it('resolves to null when the user has no profile row', async () => {
    expect(await fetchUserRole(stubClient({ data: null }), 'u1'))
      .toEqual({ status: 'resolved', role: null })
  })

  /**
   * The distinction this type exists for. A failed lookup must NOT come back as
   * "resolved: null", because callers would then report it as "you are not an owner" —
   * silently demoting an owner on a transient blip, with Settings vanishing and no
   * explanation. It has to be separable so callers can say "couldn't check" instead.
   */
  it('reports a lookup failure as unavailable, not as an absent role', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lookup = await fetchUserRole(
      stubClient({ error: { message: 'relation "profiles" does not exist' } }), 'u1',
    )
    expect(lookup.status).toBe('unavailable')
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('still denies on an unavailable lookup — failing closed', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const lookup = await fetchUserRole(stubClient({ error: { message: 'timeout' } }), 'u1')
    expect(roleSatisfies(roleOf(lookup), 'cashier')).toBe(false)
    expect(roleSatisfies(roleOf(lookup), 'owner')).toBe(false)
    spy.mockRestore()
  })
})
