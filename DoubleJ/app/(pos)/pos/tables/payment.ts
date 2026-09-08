import { payTabItemsSchema, checkoutTabSchema, type PayTabItemsInput, type CheckoutTabInput } from '@/lib/domain/tabs/schema'
import type { ZodIssue } from 'zod'
import { rateMessage, tipOrDiscountMessage } from '@/lib/features/pos/offline/translateMoneyIssue'
import { RESOLVE_GRACE_MS } from '@/lib/features/pos/offline/tabsStore'

/**
 * The pure core of the split-payment flow, shared by BOTH POS surfaces.
 *
 * Extracted because the two surfaces hand-rolled it in parallel and every rule drifted:
 * one had an in-flight guard, the other cleared busy before the local mirror ran (a second
 * tap double-drew the paid quantity, and an edit after the "Paid — but…" catch minted a
 * fresh idempotency key for a charge that may already have committed). Here the sequencing
 * is written once and unit-tested with fakes; the surfaces inject their transports.
 */

/** What a payment attempt intends, before validation. */
export type PayDraft = {
  lines: { tabItemId: string; qty: number }[]
  currency: 'usd' | 'lbp'
  rate: string        // raw field text — validation decides what it means
  discount: string
  tip: string
}

/**
 * Validation IS the pay schema, dry-run on the exact body the POST would carry — the same
 * one-source rule as the sync path's tabValidity, so an added bound reaches the keyboard
 * automatically. Returns the body to send, or a message the cashier can act on.
 */
export function buildPayInput(d: PayDraft): { ok: true; body: PayTabItemsInput } | { ok: false; message: string } {
  const r = payTabItemsSchema.safeParse({ lines: d.lines, ...moneyFields(d) })
  if (r.success) return { ok: true, body: r.data }
  return { ok: false, message: translatePayIssue(r.error.issues[0]) }
}

/**
 * The checkout twin of buildPayInput — same one-source rule against checkoutTabSchema, for
 * the bill view's server-side close. (The board's offline checkout dry-runs the whole tab
 * against the SYNC schema instead, because there the tab itself must survive the drain.)
 */
export function buildCheckoutInput(d: Omit<PayDraft, 'lines'> & { occurredAt?: string }):
  { ok: true; body: CheckoutTabInput } | { ok: false; message: string } {
  const r = checkoutTabSchema.safeParse({ ...moneyFields(d), occurredAt: d.occurredAt })
  if (r.success) return { ok: true, body: r.data }
  return { ok: false, message: translatePayIssue(r.error.issues[0]) }
}

function translatePayIssue(issue: ZodIssue): string {
  const [head] = issue.path
  if (head === 'usdLbpRate') return rateMessage(issue, 'entry')
  if (head === 'tipUsd' || head === 'discountUsd') return tipOrDiscountMessage('entry')
  if (head === 'lines') return 'Pick at least one item to pay.'
  return `This payment can't be taken (${issue.path.join('.') || 'input'}: ${issue.message}).`
}

/** The shared sanitize both builders apply before their schema dry-run. */
function moneyFields(d: { currency: 'usd' | 'lbp'; rate: string; discount: string; tip: string }) {
  const rateNum = Number(d.rate)
  const discountUsd = Math.max(Number(d.discount) || 0, 0)
  const tipUsd = Math.max(Number(d.tip) || 0, 0)
  return {
    currency: d.currency,
    usdLbpRate: d.currency === 'lbp' && rateNum > 0 ? rateNum : undefined,
    discountUsd: discountUsd || undefined,
    tipUsd: tipUsd || undefined,
  }
}

export type PayOutcome =
  | 'offline'          // provably unsendable — no attempt is minted for a request that never left
  | 'invalid'          // draft failed the schema — nothing sent, nothing durable
  | 'locked'           // an unresolved attempt already exists on this tab
  | 'failed'           // the server definitely refused (4xx) — attempt cleared
  | 'ambiguous'        // no answer / 5xx — the attempt stays PENDING; resolve before paying again
  | 'paid'             // charged and mirrored
  | 'paid-closed'      // charged, mirrored, and the payment closed the tab
  | 'paid-deferred'    // charged; the local mirror failed and the drain will replay it
  | 'paid-elsewhere'   // charged; the local row was closed/pruned mid-payment (message shown)

export type MirrorOutcome =
  | { applied: true; closed: boolean }
  | { applied: false; reason: 'row-missing' | 'row-closed' | 'already-applied' }

type AttemptRecord = { saleId: string; lines: { itemId: string; qty: number }[] }

/**
 * The sequencing, rebuilt around a DURABLE attempt instead of a React ref.
 *
 * The ref version guarded its idempotency key with a which-fields-changed heuristic, and a
 * heuristic cannot know the one thing that matters — whether the charge committed. Now:
 *
 *   validate → beginAttempt (durable, pending) → POST → markCommitted → mirror (clears it)
 *
 * and every failure lands in exactly one of three truthful states:
 *   - the server said NO (a 4xx): the charge did not happen — clear the attempt, show why;
 *   - no answer / a 5xx: UNKNOWN — the attempt stays pending, the panels lock into the
 *     Resolve flow, and nothing (not an edit, not a reload, not another window) can mint a
 *     new id until a probe settles the truth;
 *   - the server said YES but the local mirror failed: the attempt is durably `committed`
 *     and the drain replays the mirror — the tab cannot sync (and resurrect paid lines)
 *     until it lands.
 *
 * `busy` spans the whole flow, mirror included.
 */
export async function runPayFlow(d: {
  draft: PayDraft
  /** Injected so the pure tests stay pure. Ambiguity's BIRTH rule: an attempt minted while
   *  provably offline is false knowledge — the request never left the device, yet the tab
   *  would durably lock into "may have been taken" until a Resolve that itself needs a
   *  connection. Checked here, once, so both surfaces share the rule. */
  isOnline: () => boolean
  setBusy: (b: boolean) => void
  onError: (msg: string) => void
  begin: (a: { saleId: string; lines: { itemId: string; qty: number }[]; currency: 'usd' | 'lbp'; usdLbpRate?: number; discountUsd?: number; tipUsd?: number }) => Promise<unknown | 'exists' | 'not-open' | 'gone'>
  commit: (saleId: string, serverClosed: boolean) => Promise<void>
  clear: (saleId: string) => Promise<void>
  pay: (body: PayTabItemsInput & { saleId: string }) => Promise<
    { ok: true; data: { saleId?: string; tabClosed?: boolean; alreadyRecorded?: boolean } } | { ok: false; error?: string; status?: number }>
  mirror: (lines: { itemId: string; qty: number }[], saleId: string, serverClosed: boolean) => Promise<MirrorOutcome>
}): Promise<PayOutcome> {
  if (!d.isOnline()) {
    d.onError('Paying part of a tab needs a connection — move items to a new tab and check it out instead.')
    return 'offline'
  }
  const v = buildPayInput(d.draft)
  if (!v.ok) { d.onError(v.message); return 'invalid' }
  const saleId = crypto.randomUUID()
  const lines = v.body.lines.map(l => ({ itemId: l.tabItemId, qty: l.qty }))
  const began = await d.begin({
    saleId, lines, currency: v.body.currency,
    usdLbpRate: v.body.usdLbpRate, discountUsd: v.body.discountUsd, tipUsd: v.body.tipUsd,
  })
  // Three refusals, three truths — a bare null once claimed "unresolved payment" for all of
  // them, telling a cashier whose tab had simply been pruned to resolve a payment that
  // never existed.
  if (began === 'exists') { d.onError('A previous payment on this table still needs to be resolved.'); return 'locked' }
  if (began === 'not-open') { d.onError('This table was just closed — check its bill before paying.'); return 'locked' }
  if (began === 'gone') { d.onError('This table is no longer on this device — reload the page.'); return 'locked' }
  d.setBusy(true)
  try {
    const res = await d.pay({ ...v.body, saleId })
    if (!res.ok) {
      if (res.status != null && res.status >= 400 && res.status < 500) {
        // A true 4xx: the server ANSWERED and refused — the charge did not happen.
        // Everything else that reached the server without a parseable verdict is the
        // AMBIGUOUS class — a gateway can 502 after the origin committed, and an
        // unreadable 2xx body (the client truthfully reports { ok:false, status:200 })
        // means the charge COMMITTED and only the response was lost: the old `< 500`
        // predicate cleared that attempt as a refusal and invited a fresh-id re-pay.
        await d.clear(saleId)
        d.onError(res.error ?? 'Could not take the payment.')
        return 'failed'
      }
      d.onError('No answer from the server — the payment MAY have gone through. Use Resolve to check before trying again.')
      return 'ambiguous'   // the pending attempt stands; the panels lock on it
    }
    await d.commit(saleId, res.data.tabClosed === true)
    let out: MirrorOutcome
    try {
      out = await d.mirror(lines, saleId, res.data.tabClosed === true)
    } catch {
      // The charge succeeded and the attempt is durably committed — the drain (or the next
      // boot) replays this mirror before the tab can sync. Inform, don't alarm.
      d.onError('Paid — this device will finish updating the table automatically.')
      return 'paid-deferred'
    }
    if (!out.applied && out.reason === 'already-applied') {
      // The custodian's poll (any window) mirrored this sale in the gap between our
      // commit and our mirror — the receipt made our call a no-op. That is a SUCCESS,
      // not "closed in another window": the payment is charged AND reflected locally.
      return res.data.tabClosed === true ? 'paid-closed' : 'paid'
    }
    if (!out.applied) {
      d.onError('Paid — but this table was closed in another window; check its bill.')
      return 'paid-elsewhere'
    }
    return out.closed ? 'paid-closed' : 'paid'
  } finally {
    d.setBusy(false)
  }
}

export type ResolveOutcome = 'was-taken' | 'was-taken-deferred' | 'not-taken' | 'too-early' | 'unreachable'

/**
 * Settle an ambiguous attempt with the read-only probe — the truth without the charge.
 * Recorded → commit + mirror (the payment finishes exactly as if the response had arrived);
 * not recorded → clear (nothing ever happened; the panel unlocks). Never auto-charges.
 */
export async function runResolveFlow(d: {
  attempt: AttemptRecord & { serverClosed?: boolean; at: string }
  /** Injected clock, for the grace-window tests. */
  now?: () => number
  setBusy: (b: boolean) => void
  onError: (msg: string) => void
  probe: (saleId: string) => Promise<
    { ok: true; data: { recorded: boolean; tabClosed?: boolean } } | { ok: false; error?: string }>
  commit: (saleId: string, serverClosed: boolean) => Promise<void>
  clear: (saleId: string) => Promise<void>
  mirror: (lines: { itemId: string; qty: number }[], saleId: string, serverClosed: boolean) => Promise<MirrorOutcome>
}): Promise<ResolveOutcome> {
  d.setBusy(true)
  try {
    const res = await d.probe(d.attempt.saleId)
    if (!res.ok) { d.onError("Couldn't check the payment — try again when the connection is back."); return 'unreachable' }
    if (!res.data.recorded) {
      // Ambiguity's DEATH rule: "not recorded" is only "never will be" once the original
      // request can no longer be executing — Cloudflare Workers keep running after a client
      // disconnect, so a fast probe can read nothing moments before the charge lands.
      // Clearing early re-arms the fresh-id double charge the attempt exists to prevent.
      const age = (d.now ?? Date.now)() - new Date(d.attempt.at).getTime()
      if (age < RESOLVE_GRACE_MS) {
        d.onError('Too soon to be sure — try Resolve again in a moment.')
        return 'too-early'
      }
      await d.clear(d.attempt.saleId)
      return 'not-taken'
    }
    const closed = res.data.tabClosed === true
    await d.commit(d.attempt.saleId, closed)
    try {
      await d.mirror(d.attempt.lines, d.attempt.saleId, closed)
    } catch {
      d.onError('The payment HAD gone through — this device will finish updating the table automatically.')
      return 'was-taken-deferred'
    }
    return 'was-taken'
  } finally {
    d.setBusy(false)
  }
}
