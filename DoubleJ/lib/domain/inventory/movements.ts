import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import type { StockAdjustmentInput } from './schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/**
 * THE single writer to `product_movements` — the finished-goods stock pool.
 *
 * Production (slice 2) and POS (slice 3) record stock changes ONLY through this
 * module; nothing else inserts movement rows. That is the "all spine writes go
 * through the domain layer" rule, enforced by the ESLint boundary config. On-hand
 * is always derived (the product_stock view), never a stored counter.
 */
export async function recordAdjustment(sb: SB, input: StockAdjustmentInput): Promise<string> {
  const { data, error } = await sb.rpc('record_stock_adjustment', {
    p_product_id: input.productId,
    p_qty:        input.qty,
    p_note:       input.note ?? '',
  })
  if (error) throw error
  return data as string
}

/** Derived on-hand per product → Map<productId, onHand> (mirror of getCurrentStock). */
export async function onHandMap(sb: SB): Promise<Map<string, number>> {
  const { data, error } = await sb.from('product_stock').select('product_id, on_hand')
  if (error) throw error
  const m = new Map<string, number>()
  for (const r of (data ?? []) as { product_id: string; on_hand: number }[]) {
    m.set(r.product_id, Number(r.on_hand))
  }
  return m
}

/** Stock rows for the inventory page (name + class + on-hand), ordered by name. */
export async function listStock(sb: SB) {
  const { data, error } = await sb
    .from('product_stock')
    .select('product_id, name, cost_class, on_hand')
    .order('name')
  if (error) throw error
  return data
}
