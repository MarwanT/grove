import { createAdminClient } from '@/lib/supabase-admin'
import { listPosSales, getDayClose } from '@/lib/domain/ledger/service'
import { listMenuSections } from '@/lib/queries/reference'
import { beirutDayStartIso, todayInBeirut } from '@/lib/utils'
import PosHome from './PosHome'
import type { PosProduct } from './PosClient'
import type { RefSection } from '@/lib/features/pos/offline/types'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Unified POS landing. One screen: the open-tables board plus a Quick-sale action
 * (no Quick sale / Tables toggle). Loads everything both flows need — open tabs, the
 * sellable menu (with on-hand + reserved for the walk-in oversell warning), sections,
 * and today's POS total — and hands it to the offline-first `PosHome`.
 */
export default async function PosPage() {
  const supabase = createAdminClient()
  // Open tabs are deliberately NOT read here. The board reconciles from GET /api/tabs on
  // mount instead, because anything rendered into this payload is replayed from Next's
  // router cache on back-navigation — a stale list is worse than one extra round trip.
  const [productsRes, sections, reserved, onHand, todaySales, todayClose] = await Promise.all([
    (supabase as any).from('products').select('id, name, cost_class, section_id, retail_price')
      .is('archived_at', null).eq('menu_visible', true).order('name'),
    listMenuSections(supabase),
    // Reserved / on-hand come from the host's stock port once it exists (Stage 1, ports
    // commit); until then the oversell warning has nothing to warn about.
    Promise.resolve(new Map<string, number>()),
    Promise.resolve(new Map<string, number>()),
    // Today's POS total for the banner. Resilient: never break the POS if this read fails.
    listPosSales(supabase, beirutDayStartIso()).catch(() => []),
    // Has the drawer already been counted for today? A sale after that invalidates the
    // count, so the POS says so up front rather than letting it become a surprise on
    // the day-close screen — which nobody revisits after closing. Resilient: a failed
    // read must never break the POS.
    getDayClose(supabase, todayInBeirut()).catch(() => null),
  ])

  const products: PosProduct[] = ((productsRes.data ?? []) as any[]).map(p => ({
    id: p.id, name: p.name, cost_class: p.cost_class, section_id: p.section_id, retail_price: p.retail_price,
    onHand:   onHand.get(p.id) ?? 0,
    reserved: reserved.get(p.id) ?? 0,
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
    />
  )
}
