import Link from 'next/link'
import { Plus, Boxes } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listBakePlans } from '@/lib/domain/production/service'
import { reconcileDemand } from '@/lib/domain/production/reconcile'

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  planning:    { label: 'Planning',    cls: 'bg-stone-100 text-stone-600' },
  in_progress: { label: 'In progress', cls: 'bg-amber-50 text-amber-800' },
  done:        { label: 'Done',        cls: 'bg-emerald-50 text-emerald-700' },
  cancelled:   { label: 'Cancelled',   cls: 'bg-red-50 text-red-600' },
}

type BakeRow = {
  id: string; bake_number: number; status: string; planned_bake_at: string
  bake_items: { id: string; planned_qty: number; produced_qty: number }[]
}

const fmtDate = (d: string | null) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '—'

export default async function ProductionPage() {
  const supabase = createAdminClient()
  const [bakes, recon] = await Promise.all([
    listBakePlans(supabase) as Promise<BakeRow[]>,
    reconcileDemand(supabase),
  ])
  const toBake = recon.filter(l => l.toBake > 0)
  const prefill = toBake.map(l => `${l.productId}:${l.toBake}`).join(',')

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-semibold">Production</h1>
        <div className="flex items-center gap-2">
          <Link href="/stock" className="inline-flex items-center gap-1 text-stone-500 text-sm px-2 py-1.5">
            <Boxes size={16} /> Stock
          </Link>
          <Link href="/production/new" className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white">
            <Plus size={16} /> Plan bake
          </Link>
        </div>
      </div>
      <p className="text-stone-500 text-sm mb-4">
        Plan a bake for a date, list what you&apos;re baking, then record it — the finished-goods pool
        rises with a cost snapshot per batch.
      </p>

      {/* To bake — reconciled from open orders + subscriptions */}
      {recon.length > 0 && (
        <div className="mb-6 rounded-2xl border border-amber-100 bg-amber-50/40 p-4">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-semibold text-stone-800">To bake — from open orders</h2>
            {toBake.length > 0 && (
              <Link
                href={`/production/new?prefill=${encodeURIComponent(prefill)}`}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-medium text-white"
              >
                <Plus size={14} /> Plan this bake
              </Link>
            )}
          </div>
          <div className="overflow-x-auto rounded-xl border border-amber-100 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-stone-500 text-xs">
                <tr>
                  <th className="text-left font-medium px-3 py-2">Product</th>
                  <th className="text-right font-medium px-3 py-2">Demand</th>
                  <th className="text-right font-medium px-3 py-2">On hand</th>
                  <th className="text-right font-medium px-3 py-2">In production</th>
                  <th className="text-right font-medium px-3 py-2">To bake</th>
                </tr>
              </thead>
              <tbody>
                {recon.map(l => (
                  <tr key={l.productId} className="border-t border-stone-100">
                    <td className="px-3 py-2 text-stone-800">{l.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-stone-600">{l.demand}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-stone-600">{l.onHand}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-stone-600">{l.inProduction}</td>
                    <td className={`px-3 py-2 text-right tabular-nums font-semibold ${l.toBake > 0 ? 'text-amber-800' : 'text-emerald-600'}`}>
                      {l.toBake > 0 ? l.toBake : '✓'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-stone-400">
            To bake = demand − on-hand − in-production. ✓ means orders are already covered.
          </p>
        </div>
      )}

      {bakes.length === 0 ? (
        <p className="text-stone-400 text-sm">No bakes yet. Tap <strong>Plan bake</strong> to start.</p>
      ) : (
        <ul className="space-y-2">
          {bakes.map(b => {
            const badge = STATUS_BADGE[b.status] ?? STATUS_BADGE.planning
            const planned  = b.bake_items.reduce((s, i) => s + Number(i.planned_qty), 0)
            const produced = b.bake_items.reduce((s, i) => s + Number(i.produced_qty), 0)
            return (
              <li key={b.id}>
                <Link href={`/production/${b.id}`} className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-stone-800">Bake #{b.bake_number}</p>
                    <p className="text-stone-500 text-xs">
                      {fmtDate(b.planned_bake_at)} · {b.bake_items.length} product{b.bake_items.length === 1 ? '' : 's'} ·
                      {' '}{produced}/{planned} baked
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
