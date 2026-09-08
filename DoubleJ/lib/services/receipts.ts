import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import type { CreateReceiptInput } from '@/lib/validators/receipts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/**
 * Typed error so route handlers can map service-level failures to HTTP
 * statuses by `instanceof` check instead of matching error messages.
 */
export class ReceiptServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'ReceiptServiceError'
    this.status = status
  }
}

export type CreateReceiptResult = { receiptId: string; itemCount: number }

/**
 * Create one receipt (header + all line items) atomically through the
 * create_receipt RPC. total_price_usd is computed here: in LBP mode each line
 * price is divided by the receipt-level rate, and the original LBP line total
 * is retained as audit (line_price_lbp).
 */
export async function createReceipt(sb: SB, input: CreateReceiptInput): Promise<CreateReceiptResult> {
  const rate = input.currency === 'lbp' ? input.rate : null

  const items = input.items.map(it => {
    const totalUsd = input.currency === 'lbp' ? it.linePrice / (rate as number) : it.linePrice
    const linePriceLbp = input.currency === 'lbp' ? it.linePrice : null
    // Supply lines carry no ingredient / weight and never enter stock, so
    // remaining is fixed at 0; ingredient lines keep their entered remaining.
    if (it.kind === 'supply') {
      return {
        kind:            'supply',
        ingredient_id:   null,
        description:     it.description,
        brand:           null,
        weight_g:        null,
        quantity:        it.quantity,
        remaining:       0,
        line_price_lbp:  linePriceLbp,
        total_price_usd: totalUsd,
      }
    }
    return {
      kind:            'ingredient',
      ingredient_id:   it.ingredientId,
      description:     null,
      brand:           it.brand ?? null,
      weight_g:        it.weightG,
      quantity:        it.quantity,
      remaining:       it.remaining,
      line_price_lbp:  linePriceLbp,
      total_price_usd: totalUsd,
    }
  })

  const receipt = {
    store_id:     input.storeId,
    purchased_at: input.purchasedAt,
    currency:     input.currency,
    usd_lbp_rate: rate,
    note:         input.note ?? null,
  }

  const { data, error } = await sb.rpc('create_receipt', { p_receipt: receipt, p_items: items })
  if (error) throw error
  return { receiptId: data as string, itemCount: items.length }
}

/**
 * Set the remaining-units count on a single line item. Enforces
 * 0 ≤ remaining ≤ quantity (the row-level upper bound the validator can't
 * express). Throws `ReceiptServiceError` with an HTTP status hint.
 */
export async function updateItemRemaining(sb: SB, itemId: string, remaining: number): Promise<void> {
  const { data: row, error: lookupErr } = await sb
    .from('receipt_items')
    .select('quantity')
    .eq('id', itemId)
    .maybeSingle()
  if (lookupErr) throw lookupErr
  if (!row)      throw new ReceiptServiceError('Receipt item not found', 404)
  if (remaining > row.quantity) {
    throw new ReceiptServiceError('remaining cannot exceed quantity', 400)
  }

  const { error } = await sb.from('receipt_items').update({ remaining }).eq('id', itemId)
  if (error) throw error
}

export async function deleteReceiptItem(sb: SB, itemId: string): Promise<void> {
  const { error } = await sb.from('receipt_items').delete().eq('id', itemId)
  if (error) throw error
}

/** Hard-delete a receipt; its line items cascade (FK on delete cascade). */
export async function deleteReceipt(sb: SB, id: string): Promise<void> {
  const { error } = await sb.from('receipts').delete().eq('id', id)
  if (error) throw error
}
