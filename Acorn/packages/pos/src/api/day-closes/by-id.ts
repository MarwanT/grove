import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { patchDayCloseSchema } from '../../core/ledger'
import {
  reviewDayClose, amendDayClose, getDayCloseById, LedgerServiceError, canCashierRecount,
} from '../../core/ledger'

/**
 * PATCH /api/day-closes/[id] — owner sign-off, or a re-count.
 *
 *   { reviewed }                    → sign off / withdraw a sign-off   — owner only
 *   { countedUsd, countedLbp, … }   → re-count the drawer              — see below
 *
 * Re-count rights are split rather than owner-only, because the two cases are not the
 * same risk. Correcting *tonight's* count is ordinary shop work: the cashier closes,
 * a late customer walks in, and the count needs redoing before they go home — within
 * twelve hours of the close (`canCashierRecount`), which survives a close after midnight.
 * Reaching back further is the thing that wants an owner.
 *
 * This does not let a cashier hide a shortfall: `expected` is always recomputed
 * server-side from the ledger, so a re-count can only change what they say they
 * counted, never what they owed. Someone dishonest would enter a false figure the
 * first time — refusing the correction only penalises honest ones. The control that
 * matters is the owner's review, which a re-count clears.
 *
 * Gated here in code, not by RLS: these routes run on a service-role client which
 * skips RLS entirely, so a policy would fail *open*. See docs/rbac-2026-08-10.md.
 * Note this route therefore has no `role` option — the rules below ARE the gate.
 */
export const PATCH = authedRoute(
  patchDayCloseSchema,
  async ({ supabase, body, params, user, role }) => {
    const actor = await role()

    try {
      if ('reviewed' in body) {
        if (actor !== 'owner') {
          return NextResponse.json(
            { error: 'Only an owner can review a day close.' }, { status: 403 },
          )
        }
        const close = await reviewDayClose(supabase, params.id, body.reviewed, user.id)
        return NextResponse.json({ ok: true, dayClose: close })
      }

      if (actor !== 'owner') {
        const existing = await getDayCloseById(supabase, params.id)
        if (!existing) {
          return NextResponse.json({ error: 'Day close not found' }, { status: 404 })
        }
        if (!canCashierRecount(existing, new Date())) {
          return NextResponse.json(
            { error: "Only an owner can re-count a day closed more than 12 hours ago. Ask an owner to correct it." },
            { status: 403 },
          )
        }
      }

      const result = await amendDayClose(supabase, params.id, body, user.id)
      return NextResponse.json({ ok: true, ...result })
    } catch (e) {
      if (e instanceof LedgerServiceError) {
        return NextResponse.json({ error: e.message }, { status: e.status })
      }
      throw e
    }
  },
  { invalidId: 'Invalid day close id' },
)
