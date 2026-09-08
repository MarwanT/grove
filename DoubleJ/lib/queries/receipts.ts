import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, ReceiptCurrency, ReceiptItemKind } from '@/lib/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** One row on the /receipts list — header plus enough of its line items to
 *  show the total and how much is still in stock. */
export type ReceiptListRow = {
  id:           string
  receipt_no:   number
  purchased_at: string
  currency:     ReceiptCurrency
  note:         string | null
  created_at:   string
  store:        { id: string; name: string } | null
  items:        Array<{ kind: ReceiptItemKind; total_price_usd: number; quantity: number; remaining: number }>
}

export const DEFAULT_RECEIPT_LIST_LIMIT = 500

export async function listReceipts(sb: SB, limit = DEFAULT_RECEIPT_LIST_LIMIT): Promise<ReceiptListRow[]> {
  const { data } = await sb
    .from('receipts')
    .select(`
      id, receipt_no, purchased_at, currency, note, created_at,
      store:stores ( id, name ),
      items:receipt_items ( kind, total_price_usd, quantity, remaining )
    `)
    .order('purchased_at', { ascending: false })
    .order('receipt_no',   { ascending: false })
    .limit(limit)
  return (data ?? []) as unknown as ReceiptListRow[]
}

export type ReceiptItemRow = {
  id:              string
  kind:            ReceiptItemKind
  ingredient_id:   string | null
  description:     string | null
  brand:           string | null
  weight_g:        number | null
  quantity:        number
  remaining:       number
  line_price_lbp:  number | null
  total_price_usd: number
  ingredient:      { id: string; name: string } | null
}

export type ReceiptDetail = {
  id:           string
  receipt_no:   number
  purchased_at: string
  currency:     ReceiptCurrency
  usd_lbp_rate: number | null
  note:         string | null
  created_at:   string
  store:        { id: string; name: string } | null
  items:        ReceiptItemRow[]
}

export async function getReceipt(sb: SB, id: string): Promise<ReceiptDetail | null> {
  const { data } = await sb
    .from('receipts')
    .select(`
      id, receipt_no, purchased_at, currency, usd_lbp_rate, note, created_at,
      store:stores ( id, name ),
      items:receipt_items (
        id, kind, ingredient_id, description, brand, weight_g, quantity, remaining,
        line_price_lbp, total_price_usd,
        ingredient:ingredients ( id, name )
      )
    `)
    .eq('id', id)
    .maybeSingle()
  return (data ?? null) as unknown as ReceiptDetail | null
}

/**
 * Map of ingredient_id → on-hand grams (Σ `weight_g × remaining` across
 * in-stock line items). Same contract as the former
 * purchases.getCurrentStock: the bread-feasibility check at /bakes/new and
 * /orders/new, the low-stock banner, and Settings → Ingredients all read this.
 */
export async function getCurrentStock(sb: SB): Promise<Map<string, number>> {
  const { data } = await sb
    .from('receipt_items')
    .select('ingredient_id, weight_g, remaining')
    .gt('remaining', 0)
  const stock = new Map<string, number>()
  for (const r of (data ?? [])) {
    if (!r.ingredient_id) continue
    stock.set(r.ingredient_id, (stock.get(r.ingredient_id) ?? 0) + r.weight_g * r.remaining)
  }
  return stock
}
