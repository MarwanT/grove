import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { syncTabSchema } from '@/lib/domain/tabs/schema'
import { checkoutTab, TabServiceError } from '@/lib/domain/tabs/service'

/**
 * POST /api/tabs/sync — replay one offline-edited tab. (1) Mirror its state via the
 * `sync_tab` RPC (upsert tab + whole-tab-replace items). (2) If it was checked out
 * offline, post the sale via `checkoutTab` (server-computed COGS, idempotent on the
 * client-minted saleId + checkout_tab's status guard). Whole-tab + idempotent, so a
 * replay never double-posts.
 */
export const POST = authedRoute(syncTabSchema, async ({ supabase, body }) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: status, error } = await (supabase as any).rpc('sync_tab', {
    p_tab: body.tab, p_items: body.items,
  })
  if (error) throw new TabServiceError(error.message, 500)

  let saleId: string | null = null
  if (body.checkout) {
    const res = await checkoutTab(supabase, body.tab.id, { ...body.checkout })
    saleId = res.saleId
  } else if (status === 'closed') {
    // The short-circuit path MUST still name the sale that closed the tab: the client's
    // resolveClosedOutcome tells "my own split payment emptied this" from "another device
    // checked it out" by that id, and returning null here made its own-payment branch
    // unreachable — every crash-window resend raised the false conflict banner.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: closedTab, error: readErr } = await (supabase as any)
      .from('tabs').select('sale_id').eq('id', body.tab.id).maybeSingle()
    // THROW on a failed read — do not degrade to null. sync_tab has already applied and is
    // idempotent, so a 500 puts the drain into retry; a silent null would instead reach
    // resolveClosedOutcome as "no sale id", fail both own-payment matches, and raise the
    // exact false "checked out on another device" conflict this read exists to eliminate.
    if (readErr) throw new TabServiceError(`Reading the closed tab's sale failed: ${readErr.message}`, 500)
    saleId = closedTab?.sale_id ?? null
  }

  return NextResponse.json({ ok: true, status, saleId })
})
