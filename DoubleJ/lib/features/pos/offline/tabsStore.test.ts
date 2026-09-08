import { describe, it, expect } from 'vitest'
import { planMove, settleAfterPayment, settleTab, applyQtyChange, applyDeliveredStep, applyQtyStep, sanitizeItem } from './tabsStore'
import { servedOf, isServed, waitingOf } from '@/lib/domain/tabs/delivery'
import type { LocalTab, LocalTabItem } from './types'

const item = (over: Partial<LocalTabItem> & { id: string }): LocalTabItem => ({
  productId: null, name: 'x', qty: 1, unitPrice: 5, deliveredQty: 0, ...over,
})

describe('planMove', () => {
  const src = [
    item({ id: 's1', productId: 'espresso', name: 'Espresso', qty: 3, unitPrice: 2 }),
    item({ id: 's2', productId: 'olive', name: 'Olive', qty: 1, unitPrice: 9 }),
    item({ id: 's3', productId: null, name: 'Extra sauce', qty: 2, unitPrice: 3 }),
  ]

  it('merges a moved product line into an existing target line (no duplicate product_id)', () => {
    // The server's syncTabSchema rejects duplicate non-null product_id on one tab —
    // a duplicate would 400 and poison the target tab's sync forever.
    const tgt = [item({ id: 't1', productId: 'espresso', name: 'Espresso', qty: 1, unitPrice: 2 })]
    const plan = planMove(src, tgt, [{ itemId: 's1', qty: 2 }])!
    expect(plan.tgt).toHaveLength(1)
    expect(plan.tgt[0]).toMatchObject({ id: 't1', productId: 'espresso', qty: 3 })
    expect(plan.src.find(i => i.id === 's1')?.qty).toBe(1)   // remainder stays
  })

  it('keeps the target line price when merging (mirror addOrIncrement)', () => {
    const tgt = [item({ id: 't1', productId: 'espresso', qty: 1, unitPrice: 2.5 })]
    const plan = planMove(src, tgt, [{ itemId: 's1', qty: 1 }])!
    expect(plan.tgt[0].unitPrice).toBe(2.5)
  })

  it('appends with a fresh id when the target lacks the product', () => {
    const plan = planMove(src, [], [{ itemId: 's2', qty: 1 }])!
    expect(plan.tgt).toHaveLength(1)
    expect(plan.tgt[0].productId).toBe('olive')
    expect(plan.tgt[0].id).not.toBe('s2')                     // new id — no PK collision on reinsert
    expect(plan.src.find(i => i.id === 's2')).toBeUndefined() // fully moved line leaves the source
  })

  it('custom (product-less) lines always append as their own line', () => {
    const tgt = [item({ id: 't9', productId: null, name: 'Extra sauce', qty: 1, unitPrice: 3 })]
    const plan = planMove(src, tgt, [{ itemId: 's3', qty: 2 }])!
    expect(plan.tgt).toHaveLength(2)                          // never merged by name
  })

  it('two moves of the same product collapse into one target line', () => {
    // Defensive: a pre-fix DB can hold duplicate product lines on the source.
    const dupSrc = [
      item({ id: 'a', productId: 'espresso', qty: 1, unitPrice: 2 }),
      item({ id: 'b', productId: 'espresso', qty: 2, unitPrice: 2 }),
    ]
    const plan = planMove(dupSrc, [], [{ itemId: 'a', qty: 1 }, { itemId: 'b', qty: 2 }])!
    expect(plan.tgt).toHaveLength(1)
    expect(plan.tgt[0].qty).toBe(3)
  })

  it('clamps to the available qty and returns null when nothing moves', () => {
    const plan = planMove(src, [], [{ itemId: 's2', qty: 5 }])!
    expect(plan.tgt[0].qty).toBe(1)                           // clamped to what exists
    expect(planMove(src, [], [{ itemId: 'nope', qty: 1 }])).toBeNull()
    expect(planMove(src, [], [{ itemId: 's1', qty: 0 }])).toBeNull()
  })
})

describe('settleAfterPayment', () => {
  const items = [
    item({ id: 'i1', productId: 'espresso', qty: 2, unitPrice: 2 }),
    item({ id: 'i2', productId: 'olive', qty: 1, unitPrice: 9 }),
  ]

  it('decrements a partially paid line and drops an exhausted one', () => {
    const rest = settleAfterPayment(items, [{ itemId: 'i1', qty: 1 }, { itemId: 'i2', qty: 1 }])
    expect(rest).toHaveLength(1)
    expect(rest[0]).toMatchObject({ id: 'i1', qty: 1 })
  })

  it('empties when every quantity is paid (tab closes)', () => {
    expect(settleAfterPayment(items, [{ itemId: 'i1', qty: 2 }, { itemId: 'i2', qty: 1 }])).toEqual([])
  })

  it('ignores unknown item ids and clamps overpayment', () => {
    const rest = settleAfterPayment(items, [{ itemId: 'ghost', qty: 3 }, { itemId: 'i1', qty: 99 }])
    expect(rest).toHaveLength(1)
    expect(rest[0].id).toBe('i2')
  })
})

describe('settleTab', () => {
  const openTab = (over: Partial<LocalTab>): LocalTab => ({
    id: 'tab-1', label: 'Table 4', status: 'open', note: null, saleId: null,
    openedAt: '2026-08-06T10:00:00.000Z', closedAt: null,
    items: [
      item({ id: 'i1', productId: 'espresso', qty: 2, unitPrice: 2 }),
      item({ id: 'i2', productId: 'olive', qty: 1, unitPrice: 9 }),
    ],
    checkout: null, sync: 'clean', attempts: 0, lastError: null,
    updatedAt: '2026-08-06T10:05:00.000Z', ...over,
  })
  const payAll = [{ itemId: 'i1', qty: 2 }, { itemId: 'i2', qty: 1 }]

  it('a CLEAN tab that empties closes clean and adopts the sale id (mirror of the server close)', () => {
    const { next, closed } = settleTab(openTab({}), payAll, 'sale-9')
    expect(closed).toBe(true)
    expect(next.status).toBe('closed')
    expect(next.sync).toBe('clean')
    expect(next.saleId).toBe('sale-9')
  })

  it('a DIRTY tab that empties stays OPEN and dirty when the server did NOT close — its unsynced edit must still reach the server', () => {
    // Offline the baker removed an item (dirty, unsynced); the server still holds it and
    // stays open after the payment (pay_tab_items only closes when every SERVER line is
    // paid). Closing clean here would discard the removal and the next hydrate would
    // resurrect the tab with a ghost unpaid line.
    const { next, closed } = settleTab(openTab({ sync: 'dirty' }), payAll, 'sale-9')
    expect(closed).toBe(false)
    expect(next.status).toBe('open')
    expect(next.sync).toBe('dirty')
    expect(next.items).toEqual([])
    // …but it records the payment's sale id, so a later drain that meets the server's
    // 'closed' answer can recognise its own payment instead of raising the conflict banner.
    expect(next.saleId).toBe('sale-9')
  })

  it('a DIRTY tab that empties CLOSES clean when the server says the payment closed it', () => {
    // Round 14: dirty from a served-tap or rename, every line paid → the server closed the
    // tab with our own payment. Leaving it open had the next drain POST {open, items: []}
    // at a closed server tab — sync_tab answers 'closed', and the cashier got a false
    // "checked out on another device — re-ring any items you added" for a payment they
    // just took themselves. The pay route reads the status back; local guessing cannot
    // tell this case from the ghost-line case above.
    const { next, closed } = settleTab(openTab({ sync: 'dirty' }), payAll, 'sale-9', true)
    expect(closed).toBe(true)
    expect(next.status).toBe('closed')
    expect(next.sync).toBe('clean')
    expect(next.saleId).toBe('sale-9')
  })

  it('a PARTIAL payment never stamps the tab-level saleId', () => {
    // Round 15's worst finding: the partial branch stamped the split's sale id onto a tab
    // that still had items, and checkoutLocal reused it — record_sale's on-conflict-do-
    // nothing then posted no sale for the rest of the bill. The stamp belongs to the
    // EMPTIED branch only (the resend-recognition net).
    const { next, closed } = settleTab(openTab({ saleId: null }), [{ itemId: 'i1', qty: 1 }], 'sale-9')
    expect(closed).toBe(false)
    expect(next.items.length).toBeGreaterThan(0)
    expect(next.saleId).toBeNull()
  })

  it('a partial payment decrements and preserves the sync state', () => {
    const clean = settleTab(openTab({}), [{ itemId: 'i1', qty: 1 }], null)
    expect(clean.closed).toBe(false)
    expect(clean.next.sync).toBe('clean')
    expect(clean.next.items.map(i => [i.id, i.qty])).toEqual([['i1', 1], ['i2', 1]])

    const dirty = settleTab(openTab({ sync: 'dirty' }), [{ itemId: 'i1', qty: 1 }], null)
    expect(dirty.next.sync).toBe('dirty')
  })

  it('bumps updatedAt so an in-flight stale send cannot mark the settled tab clean', () => {
    const before = openTab({ sync: 'dirty' })
    const { next } = settleTab(before, [{ itemId: 'i1', qty: 1 }], null)
    expect(next.updatedAt > before.updatedAt).toBe(true)
  })
})

/**
 * The two rules that must NOT be the same. When a line's qty falls, deliveredQty
 * follows — but how depends on why, and getting it wrong is silent.
 */
describe('delivery tracking when a line shrinks', () => {
  it('SUBTRACTS on payment: paying for served units leaves the rest unserved', () => {
    // 3 croissants, 2 carried out. Customer pays for 2 — they paid for what they got,
    // so the croissant still in the kitchen must NOT read as delivered.
    const items = [item({ id: 'a', qty: 3, deliveredQty: 2 })]
    const [line] = settleAfterPayment(items, [{ itemId: 'a', qty: 2 }])
    expect(line.qty).toBe(1)
    expect(line.deliveredQty).toBe(0)
  })

  it('subtracting never goes negative', () => {
    const items = [item({ id: 'a', qty: 3, deliveredQty: 1 })]
    const [line] = settleAfterPayment(items, [{ itemId: 'a', qty: 2 }])
    expect(line.qty).toBe(1)
    expect(line.deliveredQty).toBe(0)
  })

  it('keeps the remainder served when everything served is still on the tab', () => {
    // 3 ordered, all 3 served, customer pays for 2 → the last one is still served.
    const items = [item({ id: 'a', qty: 3, deliveredQty: 3 })]
    const [line] = settleAfterPayment(items, [{ itemId: 'a', qty: 2 }])
    expect(line.qty).toBe(1)
    expect(line.deliveredQty).toBe(1)
  })

  it('draws nothing for a negative qty — num() floors it, no Math.max needed', () => {
    const items = [item({ id: 'a', qty: 3, deliveredQty: 2 })]
    expect(settleAfterPayment(items, [{ itemId: 'a', qty: -5 }])).toBe(items)   // identity: untouched
  })

  it('a fully paid line leaves the tab entirely', () => {
    const items = [item({ id: 'a', qty: 2, deliveredQty: 2 })]
    expect(settleAfterPayment(items, [{ itemId: 'a', qty: 2 }])).toEqual([])
  })

  it('CLAMPS on a manual qty edit: units already served stay served', () => {
    // 3 croissants, 2 carried out, one cancelled → the 2 served are still served.
    // Subtracting here would wrongly un-serve a croissant already on the table.
    const [line] = applyQtyChange([item({ id: 'a', qty: 3, deliveredQty: 2 })], 'a', 2)
    expect(line.qty).toBe(2)
    expect(line.deliveredQty).toBe(2)
  })

  it('clamping caps deliveredQty at the new, lower qty', () => {
    const [line] = applyQtyChange([item({ id: 'a', qty: 3, deliveredQty: 3 })], 'a', 1)
    expect(line.deliveredQty).toBe(1)
  })

  it('raising qty leaves deliveredQty alone (the extra unit is unserved)', () => {
    const [line] = applyQtyChange([item({ id: 'a', qty: 2, deliveredQty: 2 })], 'a', 5)
    expect(line.qty).toBe(5)
    expect(line.deliveredQty).toBe(2)
  })

  it('draws nothing from a poisoned line instead of writing NaN qty and NaN served', () => {
    const items = [item({ id: 'a', qty: NaN, deliveredQty: 1 })]
    const [line] = settleAfterPayment(items, [{ itemId: 'a', qty: 1 }])
    expect(line).toEqual(items[0])   // untouched — no NaN qty, no NaN deliveredQty
  })

  it('an unknown item id leaves the list identical, so no write is queued', () => {
    const items = [item({ id: 'a', qty: 2, deliveredQty: 1 })]
    expect(applyQtyChange(items, 'zz', 5)).toBe(items)
    expect(applyQtyChange(items, 'a', NaN)).toBe(items)
  })

  it('items MOVED to another tab take their served count with them', () => {
    // This assertion used to demand deliveredQty 0 on the target, on the reading that a
    // move means "wrong table", where under-claiming costs only a redundant check.
    //
    // SETTLED BY THE USER (2026-08-31), asked directly what Split is for: someone on a
    // shared table leaving early and paying their part, or two families whose orders were
    // taken as one batch and separated later. Both are the SAME physical table, split
    // after the food has been carried out — never a mis-delivery correction. So the old
    // behaviour cried wolf at the worst moment: the instant you split, both tabs announced
    // "still to serve" for plates people were eating, while someone was trying to pay.
    //
    // The move conserves served units rather than inventing them: min(drawn, served), so
    // the total across both tabs is unchanged and nothing is over-claimed in aggregate. A
    // genuine wrong-table move would now over-claim on the target — accepted, because it
    // is not a workflow here, and un-marking is two taps against one-tap-per-unit to clear
    // a false alarm after every split.
    const src = [item({ id: 'a', productId: 'p', name: 'Espresso', qty: 3, deliveredQty: 2 })]
    const moved = planMove(src, [], [{ itemId: 'a', qty: 2 }])!
    expect(moved.src[0].qty).toBe(1)
    expect(moved.src[0].deliveredQty).toBe(0)   // the unserved one stayed behind
    expect(moved.tgt[0].qty).toBe(2)
    expect(moved.tgt[0].deliveredQty).toBe(2)   // the served two went with it
  })

  it('moving MORE units than were served does not invent served ones', () => {
    const src = [item({ id: 'a', productId: 'p', name: 'Espresso', qty: 3, deliveredQty: 1 })]
    const moved = planMove(src, [], [{ itemId: 'a', qty: 3 }])!
    expect(moved.tgt[0]).toMatchObject({ qty: 3, deliveredQty: 1 })
    expect(moved.src).toHaveLength(0)
  })

  it('moving unserved units leaves the target unserved', () => {
    const src = [item({ id: 'a', productId: 'p', name: 'Espresso', qty: 2, deliveredQty: 0 })]
    const moved = planMove(src, [], [{ itemId: 'a', qty: 2 }])!
    expect(moved.tgt[0].deliveredQty).toBe(0)
  })
})

/**
 * The stepper's contract. Untested until the third review round, despite being the
 * load-bearing half of the fast-tap fix.
 */
describe('applyDeliveredStep', () => {
  it('folds the delta into the stored count', () => {
    const { result } = applyDeliveredStep([item({ id: 'a', qty: 5, deliveredQty: 2 })], 'a', +1)
    expect(result).toEqual({ delivered: 3, qty: 5, done: false })
  })

  it('clamps at both ends', () => {
    const up = applyDeliveredStep([item({ id: 'a', qty: 2, deliveredQty: 2 })], 'a', +1)
    expect(up.result?.delivered).toBe(2)
    const down = applyDeliveredStep([item({ id: 'a', qty: 2, deliveredQty: 0 })], 'a', -1)
    expect(down.result?.delivered).toBe(0)
  })

  it('reports done at exactly qty, not before', () => {
    const almost = applyDeliveredStep([item({ id: 'a', qty: 3, deliveredQty: 1 })], 'a', +1)
    expect(almost.result?.done).toBe(false)
    const exact = applyDeliveredStep([item({ id: 'a', qty: 3, deliveredQty: 2 })], 'a', +1)
    expect(exact.result?.done).toBe(true)
  })

  /**
   * The regression the delta design exists for. The caller used to compare the fresh count
   * against `qty` read off a lagging render: bump a line 2→3 and immediately tap
   * served-plus, and it collapsed a line that was only 2/3. `done` must come from the
   * STORED qty.
   */
  it('computes done against the stored qty, not a stale one', () => {
    const { result } = applyDeliveredStep([item({ id: 'a', qty: 3, deliveredQty: 1 })], 'a', +1)
    expect(result).toEqual({ delivered: 2, qty: 3, done: false })
  })

  it('tolerates a legacy row with no deliveredQty', () => {
    const legacy = [{ id: 'a', productId: null, name: 'x', qty: 2, unitPrice: 1 } as never]
    const { result } = applyDeliveredStep(legacy, 'a', +1)
    expect(result?.delivered).toBe(1)
  })

  it('leaves other lines untouched and returns null for an unknown id', () => {
    const items = [item({ id: 'a', qty: 2, deliveredQty: 1 }), item({ id: 'b', qty: 2, deliveredQty: 0 })]
    const { items: next, result } = applyDeliveredStep(items, 'zz', +1)
    expect(result).toBeNull()
    expect(next).toEqual(items)
  })

  // Guarding only the served count still let `Math.min(x, NaN)` through, writing NaN
  // straight back into deliveredQty — re-poisoning the field servedOf keeps clean.
  it('never writes NaN back when the stored qty is poisoned', () => {
    const poisoned = [item({ id: 'a', qty: NaN, deliveredQty: 0 })]
    const { items: next, result } = applyDeliveredStep(poisoned, 'a', +1)
    expect(Number.isNaN(result!.delivered)).toBe(false)
    expect(next.every(i => Number.isFinite(i.deliveredQty))).toBe(true)
  })
})

/**
 * The silent-failure guard. A poisoned count used to make waitingOf's reduce NaN, which
 * made `waiting > 0` false and removed the badge, the band AND the checkout warning at
 * once — the feature looking like it worked while reporting nothing.
 */
describe('servedOf / waitingOf', () => {
  it('reads a normal count', () => {
    expect(servedOf({ deliveredQty: 2 })).toBe(2)
  })

  it('treats a missing count as zero', () => {
    expect(servedOf({})).toBe(0)
    expect(servedOf({ deliveredQty: undefined })).toBe(0)
  })

  // `?? 0` does NOT catch this — it tests null/undefined only, and NaN is sticky.
  it('treats a poisoned NaN count as zero', () => {
    expect(servedOf({ deliveredQty: NaN })).toBe(0)
  })

  it('counts what is still to serve', () => {
    const t = { items: [item({ id: 'a', qty: 3, deliveredQty: 1 }), item({ id: 'b', qty: 2, deliveredQty: 2 })] }
    expect(waitingOf(t)).toBe(2)
  })

  it('stays a real number when one row is poisoned', () => {
    const t = { items: [item({ id: 'a', qty: 3, deliveredQty: NaN }), item({ id: 'b', qty: 2, deliveredQty: 2 })] }
    expect(waitingOf(t)).toBe(3)
    expect(Number.isNaN(waitingOf(t))).toBe(false)
  })

  it('never goes negative if a count somehow exceeds qty', () => {
    expect(waitingOf({ items: [item({ id: 'a', qty: 1, deliveredQty: 5 })] })).toBe(0)
  })

  it('floors a negative count at 0, like the database does', () => {
    // tab_items carries `check (delivered_qty >= 0)`, so no writer produces one — but
    // unfiltered a −1 made waitingOf compute max(0, qty − (−1)) and over-report by one,
    // while isServed stayed false forever, leaving the line unable ever to read Served.
    expect(servedOf({ deliveredQty: -1 })).toBe(0)
    expect(waitingOf({ items: [item({ id: 'a', qty: 3, deliveredQty: -1 })] })).toBe(3)
    expect(isServed({ qty: 3, deliveredQty: -1 })).toBe(false)
    // Round 14 flipped this case: a poisoned qty (negative/NaN → num() = 0) used to read
    // "served" because servedOf >= 0 is trivially true — the grey pill, quiet badge and
    // absent checkout warnings all-clearing on exactly the line no one can account for.
    // Not-served keeps it visible.
    expect(isServed({ qty: -2, deliveredQty: 0 })).toBe(false)
    expect(isServed({ qty: NaN, deliveredQty: 0 })).toBe(false)
    expect(isServed({ qty: NaN, deliveredQty: 5 })).toBe(false)
  })
})

describe('applyDeliveredStep no-op detection', () => {
  it('reports changed=false for a tap clamped at the top', () => {
    const r = applyDeliveredStep([item({ id: 'a', qty: 2, deliveredQty: 2 })], 'a', +1)
    expect(r.changed).toBe(false)
    expect(r.result?.delivered).toBe(2)
  })

  it('reports changed=false for a tap clamped at zero', () => {
    const r = applyDeliveredStep([item({ id: 'a', qty: 2, deliveredQty: 0 })], 'a', -1)
    expect(r.changed).toBe(false)
  })

  it('reports changed=true for a real move', () => {
    const r = applyDeliveredStep([item({ id: 'a', qty: 2, deliveredQty: 0 })], 'a', +1)
    expect(r.changed).toBe(true)
  })
})


/**
 * The ordered-qty stepper's contract, and the reason it is a delta.
 *
 * The +/- buttons used to send an absolute `it.qty ± 1` read off the render, which lags the
 * IndexedDB write → notify → refresh → setState cycle. Fast taps therefore all read the same
 * stale qty and wrote the same value, and applyQtyChange's no-op check swallowed the
 * duplicates — so taps vanished silently, on the number that decides the bill.
 */
describe('applyQtyStep', () => {
  const line = (over: Partial<LocalTabItem> = {}) => item({ id: 'a', qty: 2, deliveredQty: 0, ...over })

  it('folds repeated steps instead of overwriting with a stale absolute', () => {
    // Three "+1" taps that all rendered qty 2. Absolute writes landed on 3; deltas reach 5.
    let items = [line()]
    for (let n = 0; n < 3; n++) items = applyQtyStep(items, 'a', +1)
    expect(items[0].qty).toBe(5)
  })

  it('steps down and drops the line when it reaches zero', () => {
    expect(applyQtyStep([line({ qty: 1 })], 'a', -1)).toEqual([])
  })

  it('clamps deliveredQty on the way down, like a manual edit', () => {
    // Delegating to applyQtyChange is what keeps this rule in one place.
    const [l] = applyQtyStep([line({ qty: 3, deliveredQty: 3 })], 'a', -2)
    expect(l).toMatchObject({ qty: 1, deliveredQty: 1 })
  })

  it('treats a poisoned qty as 0 rather than stepping from NaN', () => {
    const [l] = applyQtyStep([line({ qty: NaN, deliveredQty: 0 })], 'a', +2)
    expect(l.qty).toBe(2)
  })

  it('leaves the list identical for an unknown id, so no write is queued', () => {
    const items = [line()]
    expect(applyQtyStep(items, 'zz', +1)).toBe(items)
  })
})

/** planMove's merge was the one delivery write still reading a stored qty raw. */
describe('planMove onto a poisoned target line', () => {
  it('repairs the target rather than writing NaN into the payload', () => {
    const src = [item({ id: 'a', productId: 'p', name: 'Espresso', qty: 2, deliveredQty: 2 })]
    const tgt = [item({ id: 'b', productId: 'p', name: 'Espresso', qty: NaN, deliveredQty: 0 })]
    const moved = planMove(src, tgt, [{ itemId: 'a', qty: 2 }])!
    expect(Number.isFinite(moved.tgt[0].qty)).toBe(true)
    expect(Number.isFinite(moved.tgt[0].deliveredQty)).toBe(true)
    expect(moved.tgt[0]).toMatchObject({ qty: 2, deliveredQty: 2 })
  })
})

/**
 * The write boundary (round 16): the store must be unable to HOLD poison, no matter which
 * constructor is called or by whom — fifteen rounds each found "the last unguarded reader",
 * because the guards lived on reads.
 */
describe('sanitizeItem', () => {
  const raw = { id: 'i', productId: null, name: 'X', qty: NaN, unitPrice: NaN, deliveredQty: undefined }

  it('collapses NaN/negative counts to 0 and a non-finite price to null', () => {
    expect(sanitizeItem(raw)).toMatchObject({ qty: 0, deliveredQty: 0, unitPrice: null })
    expect(sanitizeItem({ ...raw, qty: -3, deliveredQty: -1 })).toMatchObject({ qty: 0, deliveredQty: 0 })
  })

  it('passes healthy values through untouched, negatives-as-money included', () => {
    expect(sanitizeItem({ ...raw, qty: 2, unitPrice: 3.5, deliveredQty: 1 }))
      .toMatchObject({ qty: 2, unitPrice: 3.5, deliveredQty: 1 })
    // money()'s rule: a negative price stays visible rather than being normalised away.
    expect(sanitizeItem({ ...raw, qty: 1, unitPrice: -2 }).unitPrice).toBe(-2)
  })
})
