'use client'

import { useAcornPos } from '../providers'
import { lbpDue } from '../../core/money'

/**
 * The LBP line under a payment's USD total, shared by every payment surface. With a cash
 * step configured it is the exact amount to collect, because the ledger records the same
 * figure and the drawer is reconciled against it; without one it stays an approximation.
 */
export default function LbpDue({ currency, rate, total, tip }: {
  currency: 'usd' | 'lbp'; rate: number; total: number; tip: number
}) {
  const { currencies: { secondary } } = useAcornPos()
  if (currency !== 'lbp' || !(rate > 0)) return null
  const step = secondary?.cashStep
  const amount = lbpDue(total, tip, rate, step).toLocaleString('en-US')
  return step != null && step > 1
    ? <span className="block text-sm font-medium text-stone-700 tabular-nums">Collect {amount} LBP</span>
    : <span className="block text-xs text-stone-400 tabular-nums">≈ {amount} LBP</span>
}
