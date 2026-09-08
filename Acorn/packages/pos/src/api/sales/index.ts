import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { recordSaleSchema } from '../../core/ledger'
import { recordSale } from '../../core/ledger'

/**
 * POST /api/sales — record a walk-in POS sale: lines with COGS from the host's cost
 * port, revenue to the ledger. Idempotent on the client-generated `id`, so a retry or
 * the offline outbox replay never double-posts.
 */
export const POST = authedRoute(recordSaleSchema, async ({ supabase, body, ports }) => {
  const result = await recordSale(supabase, body, ports)
  return NextResponse.json({ ok: true, ...result })
})
