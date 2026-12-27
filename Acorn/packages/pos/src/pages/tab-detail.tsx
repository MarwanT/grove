import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { getAcornPos, createAdminClient, currentRole } from '../server'
import { getTab, listTabSales } from '../core/tabs'
import { currentBusinessDate } from '../core/ledger'
import { listMenuSections } from '../core/menu'
import { TabDetailClient, type TabDetail, type TabSale } from '../react'
import type { MenuPickerProduct } from '../react'

/* eslint-disable @typescript-eslint/no-explicit-any */

type Ctx = { params: Promise<{ id: string }> }

export default async function TabDetailPage({ params }: Ctx) {
  const { id } = await params
  const canEditDate = (await currentRole()) === 'owner'   // sale-date edits are owner-only
  const supabase = createAdminClient()
  const { calendar } = getAcornPos()
  // Resilient like the POS: a bill must open even if this read fails; the fallback only
  // changes the checkout date's default.
  const businessDate = await currentBusinessDate(supabase).catch(() => calendar.today())

  const [tab, productsRes, sections, tabSales] = await Promise.all([
    getTab(supabase, id) as Promise<any>,
    (supabase as any).from('products')
      .select('id, name, section_id, retail_price')
      .is('archived_at', null).eq('menu_visible', true).order('name'),
    listMenuSections(supabase),
    listTabSales(supabase, id),   // versions (Revisions trail) + payments (the bill), one query
  ])
  const { versions, payments } = tabSales
  if (!tab) notFound()

  // Closed tab → load its sale for the bill's true total/discount/currency.
  let sale: TabSale = null
  if (tab.status === 'closed' && tab.sale_id) {
    const [{ data }, { data: cash }] = await Promise.all([
      (supabase as any).from('sales')
        .select('occurred_at, business_date, subtotal_usd, discount_usd, total_usd, tip_usd, currency, usd_lbp_rate')
        .eq('id', tab.sale_id).maybeSingle(),
      // The bill shows the LBP that was recorded, not a fresh conversion: a cash step
      // configured later must not restate what an older sale took.
      (supabase as any).from('ledger_entries')
        .select('amount_original').eq('sale_id', tab.sale_id).eq('currency', 'lbp')
        .in('category', ['sale_revenue', 'tip']),
    ])
    const legs = ((cash ?? []) as { amount_original: number | null }[]).map(l => l.amount_original)
    const lbp_paid = legs.length > 0 && legs.every(a => a != null)
      ? legs.reduce<number>((s, a) => s + Math.round(Number(a)), 0) : null
    sale = data ? { ...data, lbp_paid } as TabSale : null
  }

  const detail: TabDetail = {
    id: tab.id, label: tab.label, status: tab.status,
    note: tab.note, saleId: tab.sale_id,
    openedAt: tab.opened_at, closedAt: tab.closed_at,
    items: (tab.tab_items ?? []).map((i: any) => ({
      id: i.id, productId: i.product_id, name: i.product?.name ?? i.label ?? '—',
      qty: Number(i.qty), unitPrice: i.unit_price_usd != null ? Number(i.unit_price_usd) : null,
      deliveredQty: Number(i.delivered_qty ?? 0),
    })),
  }
  const products = (productsRes.data ?? []) as MenuPickerProduct[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/pos" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Tables
      </Link>
      <TabDetailClient tab={detail} products={products} sections={sections} sale={sale} versions={versions} payments={payments} businessDate={businessDate} canEditDate={canEditDate} />
    </div>
  )
}
