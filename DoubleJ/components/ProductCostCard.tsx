import { formatUSD } from '@/lib/utils'
import type { CostBreakdown } from '@/lib/domain/products/cost'

/**
 * The resource-cost breakdown for one menu item: what it costs to make (or buy),
 * split by source, versus its retail price. Display-only, server-rendered. Costs
 * are rough estimates — ingredient $/g comes from receipts (assessment §6).
 */
export default function ProductCostCard({
  breakdown, retailPrice, nameById,
}: {
  breakdown: CostBreakdown
  retailPrice: number | null
  nameById?: Map<string, string>
}) {
  const cost   = breakdown.total
  const margin = retailPrice != null ? retailPrice - cost : null
  const marginPct =
    retailPrice != null && retailPrice > 0 ? (margin! / retailPrice) * 100 : null

  return (
    <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-4 mb-6 text-sm">
      <p className="text-xs uppercase tracking-wider text-stone-500 font-semibold mb-2">Resource cost</p>

      {breakdown.kind === 'produced' && (
        <>
          <Row label="Ingredients" amount={breakdown.ingredients} />
          <Row label="Overhead (gas etc.)" amount={breakdown.overhead} />
          <Row label="Labor (prep)" amount={breakdown.labor} />
        </>
      )}

      {breakdown.kind === 'resale' && <Row label="Buy price" amount={breakdown.buy} />}

      {breakdown.kind === 'assembled' && (
        <>
          {breakdown.components.map((c, i) => (
            <Row
              key={`${c.componentKind}-${c.id}-${i}`}
              label={`${nameById?.get(c.id) ?? 'Component'} · ${c.detail}`}
              amount={c.subtotal}
            />
          ))}
          <Row label="Labor (prep)" amount={breakdown.labor} />
        </>
      )}

      {breakdown.kind === 'unknown' && (
        <p className="text-stone-400 py-1">Cost model not available for this item.</p>
      )}

      <Row label="Total unit cost" amount={cost} bold />

      <div className="mt-3 pt-3 border-t border-stone-100 space-y-1">
        <Row label="Retail price" amount={retailPrice} />
        {margin != null ? (
          <div className="flex items-center justify-between py-1 font-semibold">
            <span className="text-stone-700">Margin</span>
            <span className={margin >= 0 ? 'text-green-700' : 'text-red-700'}>
              {formatUSD(margin)}
              {marginPct != null && (
                <span className="ml-1 text-xs font-normal text-stone-400 tabular-nums">
                  ({marginPct.toFixed(0)}%)
                </span>
              )}
            </span>
          </div>
        ) : (
          <p className="text-stone-400 text-xs py-1">Set a retail price to see the margin.</p>
        )}
      </div>

      <p className="text-stone-400 text-xs mt-3">
        Rough estimate — ingredient $/g from receipts; overhead + labor per unit.
      </p>
    </div>
  )
}

function Row({ label, amount, bold }: { label: string; amount: number | null; bold?: boolean }) {
  return (
    <div className={`flex items-center justify-between py-1 ${
      bold ? 'pt-2 border-t border-stone-100 font-semibold text-stone-800' : 'text-stone-600'
    }`}>
      <span>{label}</span>
      <span className="tabular-nums">{amount != null ? formatUSD(amount) : '—'}</span>
    </div>
  )
}
