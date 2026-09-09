import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authedRoute } from '../../server'

/* eslint-disable @typescript-eslint/no-explicit-any */

const schema = z.object({ tipUsd: z.number().nonnegative().max(1_000_000) })

/**
 * PATCH /api/sales/[id]/tip — set the tip on an already-recorded sale (a tip that was
 * forgotten at checkout, or a correction). Delegates to amend_sale_tip, which rewrites
 * only the sale's tip_usd + its `tip` ledger entry — revenue is never touched.
 */
export const PATCH = authedRoute(schema, async ({ supabase, params, body }) => {
  const { error } = await (supabase as any)
    .rpc('amend_sale_tip', { p_sale_id: params.id, p_tip_usd: body.tipUsd })
  if (error) {
    // amend_sale_tip raises 'Sale % not found' → 404 and SALE_SUPERSEDED (the sale was
    // reopened since this bill was rendered) → 409; don't leak raw driver errors otherwise.
    const msg = error.message ?? ''
    if (/SALE_SUPERSEDED/.test(msg)) {
      return NextResponse.json({ error: 'This sale was reopened — reload the bill and edit the tip on the current one.' }, { status: 409 })
    }
    const notFound = /not found/i.test(msg)
    return NextResponse.json(
      { error: notFound ? 'Sale not found' : 'Could not update the tip' },
      { status: notFound ? 404 : 500 },
    )
  }

  return NextResponse.json({ ok: true })
}, { invalidId: 'Invalid sale id' })
