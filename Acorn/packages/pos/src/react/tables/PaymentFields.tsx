'use client'

import { useAcornPos } from '../providers'

const fieldCls = 'rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

/**
 * The one currency/rate/discount/tip row, shared by BOTH POS surfaces and both panels.
 * Promoted from TabDetailClient's PaymentInputs because the board inlined its own two
 * copies and the rules drifted per copy (round 14/15: one had no disabled pin, so a
 * mid-flight edit reset the payment's idempotency key).
 *
 * `disabled` while a payment is in flight is load-bearing, not cosmetic: usePayment's
 * key-reset-on-edit effect watches these values, and an edit landing mid-POST would mint
 * a fresh idempotency key for the retry of a charge that may already have committed.
 */
export default function PaymentFields({ currency, setCurrency, rate, setRate, discount, setDiscount, tip, setTip, disabled = false, dense = false }: {
  currency: 'usd' | 'lbp'; setCurrency: (c: 'usd' | 'lbp') => void
  rate: string; setRate: (v: string) => void
  discount: string; setDiscount: (v: string) => void
  tip: string; setTip: (v: string) => void
  disabled?: boolean
  /** Tight widths for the board's split row. */
  dense?: boolean
}) {
  const toggle = dense ? 'px-2.5 py-1' : 'px-3 py-1.5'
  const { currencies: { secondary } } = useAcornPos()
  const code = secondary?.code.toUpperCase() ?? 'LBP'
  return (
    <>
      {secondary && (
        <div className="flex rounded-lg border border-stone-200 overflow-hidden text-sm">
          <button onClick={() => setCurrency('usd')} disabled={disabled} className={`${toggle} ${currency === 'usd' ? 'bg-amber-800 text-white' : 'bg-white text-stone-600'}`}>USD</button>
          <button onClick={() => setCurrency('lbp')} disabled={disabled} className={`${toggle} ${currency === 'lbp' ? 'bg-amber-800 text-white' : 'bg-white text-stone-600'}`}>{code}</button>
        </div>
      )}
      {currency === 'lbp' && (
        <input value={rate} onChange={e => setRate(e.target.value)} disabled={disabled} inputMode="decimal"
          placeholder={dense ? 'rate' : `USD→${code} rate`} className={`${fieldCls} ${dense ? 'w-20' : 'flex-1'}`} />
      )}
      <input value={discount} onChange={e => setDiscount(e.target.value)} disabled={disabled} inputMode="decimal"
        placeholder={dense ? 'Disc $' : 'Discount $'} className={`${fieldCls} ${dense ? 'w-16' : 'w-24'}`} />
      <input value={tip} onChange={e => setTip(e.target.value)} disabled={disabled} inputMode="decimal"
        placeholder="Tip $" className={`${fieldCls} ${dense ? 'w-14' : 'w-20'}`} />
    </>
  )
}
