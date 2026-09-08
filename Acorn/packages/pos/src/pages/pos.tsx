import { createAdminClient, getAcornPos } from '../server'
import { listPosSales, getDayClose, currentBusinessDate } from '../core/ledger'
import { listMenuSections } from '../core/menu'
import { PosHome } from '../react'
import type { PosProduct } from '../react'
import type { RefSection } from '../core/offline'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Unified POS landing. One screen: the open-tables board plus a Quick-sale action
 * (no Quick sale / Tables toggle). Loads everything both flows need — open tabs, the
 * sellable menu (with the host's stock figures for the walk-in oversell warning), sections,
 * and today's POS total — and hands it to the offline-first `PosHome`.
 */
export default async function PosPage() {
  const supabase = createAdminClient()
  // The day a sale rung now belongs to. Resilient: the POS must never break on this read.
  const businessDate = await currentBusinessDate(supabase).catch(() => calendar.today())
  const { calendar, ports } = getAcornPos()
  // Open tabs are deliberately NOT read here. The board reconciles from GET /api/tabs on
  // mount instead, because anything rendered into this payload is replayed from Next's
  // router cache on back-navigation — a stale list is worse than one extra round trip.
  const [productsRes, sections, todaySales, todayClose] = await Promise.all([
    (supabase as any).from('products').select('id, name, section_id, retail_price')
      .is('archived_at', null).eq('menu_visible', true).order('name'),
    listMenuSections(supabase),
    // Today's POS total for the banner. Resilient: never break the POS if this read fails.
    listPosSales(supabase, undefined, 2000, businessDate).catch(() => []),
    // Has the drawer already been counted for today? A sale after that invalidates the
    // count, so the POS says so up front rather than letting it become a surprise on
    // the day-close screen — which nobody revisits after closing. Resilient: a failed
    // read must never break the POS.
    getDayClose(supabase, businessDate).catch(() => null),
  ])

  const rows = (productsRes.data ?? []) as { id: string; name: string; section_id: string | null; retail_price: number | null }[]
  // The host's stock port (optional): on-hand + reserved for the products it tracks. Resilient
  // — a failed read must never break the POS; it only silences the oversell warning.
  const stock = ports.stock
    ? await ports.stock(supabase, rows.map(r => r.id)).catch(() => new Map<string, { onHand: number; reserved: number }>())
    : new Map<string, { onHand: number; reserved: number }>()
  const products: PosProduct[] = rows.map(p => ({
    id: p.id, name: p.name, section_id: p.section_id, retail_price: p.retail_price,
    stock: stock.get(p.id),
  }))
  const todayTotal = {
    revenue: todaySales.reduce((a, s) => a + s.totalUsd, 0),
    count:   todaySales.length,
  }

  return (
    <PosHome
      products={products}
      sections={sections as RefSection[]}
      todayTotal={todayTotal}
      todayClosed={todayClose != null}
      businessDate={businessDate}
    />
  )
}
