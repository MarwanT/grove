import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { recordSaleSchema } from '@/lib/domain/ledger/schema'
import { recordSale } from '@/lib/domain/ledger/service'

/**
 * POST /api/sales — record a POS sale: draw the finished-goods pool down (produced
 * items), post revenue to the ledger, and — when tied to a demand order — set
 * order_items.fulfilled_qty. Idempotent on the client-generated `id`, so a retry
 * or the Slice-5 offline outbox replay never double-posts.
 */
export const POST = authedRoute(recordSaleSchema, async ({ supabase, body }) => {
  const result = await recordSale(supabase, body)
  return NextResponse.json({ ok: true, ...result })
})
