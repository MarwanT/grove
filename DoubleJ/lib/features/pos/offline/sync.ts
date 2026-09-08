// The drain: replay queued sales to /api/sales. Single-flight, idempotent
// (keyed on the client UUID → record_sale's `on conflict (id) do nothing`), and
// crash-safe. It replays through the /api/sales route (not a direct table write)
// so COGS stays server-computed — the browser never posts costs.
import { isOnline } from './net'
import { withDrainLock } from './lock'
import { getDB } from './db'
import { createDrainEngine } from './drainEngine'
import { listByStatus, putRows, resetOrphans, pruneSynced, retryFailed } from './outbox'
import type { OutboxRow } from './types'

// Backoff lives in the shared engine; re-exported so existing imports (tests) keep working.
export { computeBackoff } from './drainEngine'

// ── change notification (lets the UI re-read outbox counts) ──────────────────
type Listener = () => void
const listeners = new Set<Listener>()
export function onOutboxChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function notify() {
  listeners.forEach((fn) => fn())
}

/** Fire the change listeners once — e.g. to prime an initial UI read on mount. */
export function pokeOutbox() {
  notify()
}

function bySeq(a: OutboxRow, b: OutboxRow) {
  return (a.seq ?? 0) - (b.seq ?? 0)
}

type SendKind = 'ok' | 'retry' | 'fail'
type SendOutcome =
  | { kind: 'ok' }
  | { kind: 'retry'; error: string } // offline / 5xx / 408 / 429 / signed-out — keep pending, back off
  | { kind: 'fail'; error: string } // 4xx validation — the payload is bad; poison it

/**
 * Classify an HTTP status into replay semantics (pure, unit-tested). A long
 * offline stretch or an expired session must NEVER drop a sale, so transient
 * conditions retry and only a genuine client error (bad payload) poisons the row:
 *   2xx                    → ok
 *   401 / redirected       → retry (signed out — re-auth flushes the queue)
 *   5xx / 408 / 429        → retry (server/transient — back off)
 *   other 4xx              → fail (poison; a human resolves it)
 */
export function classifyStatus(status: number, redirected: boolean): SendKind {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 401 || redirected) return 'retry'
  if (status >= 500 || status === 408 || status === 429) return 'retry'
  return 'fail'
}

/** POST one queued sale and classify the response. */
async function send(row: OutboxRow): Promise<SendOutcome> {
  let res: Response
  try {
    res = await fetch('/api/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(row.payload),
    })
  } catch (e) {
    return { kind: 'retry', error: e instanceof Error ? e.message : 'Network error' }
  }
  const kind = classifyStatus(res.status, res.redirected)
  if (kind === 'ok') return { kind: 'ok' }
  if (kind === 'retry') {
    const error =
      res.status === 401 || res.redirected
        ? 'Signed out — sign in to sync queued sales.'
        : `Server error (HTTP ${res.status})`
    return { kind: 'retry', error }
  }
  let msg = `HTTP ${res.status}`
  try {
    const j = await res.json()
    if (j?.error) msg = j.error
  } catch {
    /* non-JSON body — keep the status message */
  }
  return { kind: 'fail', error: msg }
}

/**
 * The outbox drain pass, hosted by the shared engine (single-flight within a tab) and
 * serialized across browser tabs by Web Locks — only one tab drains at a time; others
 * skip. Resets orphans, then replays pending rows oldest-first. A poisoned row (4xx)
 * is marked `failed` and skipped so it can't block the queue; a retryable row stays
 * `pending` and a backoff is scheduled.
 */
const engine = createDrainEngine({
  runPass: async ({ scheduleRetry }) => {
    // Same rule as the tab drain: resolve the DB handle BEFORE the cross-window lock, or a
    // blocked upgrade in this window strands the lock and starves the healthy window too.
    await getDB()
    await withDrainLock('pos-sales-sync', async () => {
      if ((await resetOrphans()) > 0) notify()
      if (!isOnline()) return
      for (;;) {
        if (!isOnline()) break
        const pending = (await listByStatus('pending')).sort(bySeq)
        if (pending.length === 0) break
        const row = pending[0]

        // Claim the row so a concurrent boot-reset won't re-grab it.
        await putRows([{ ...row, status: 'syncing' }])
        notify()

        const outcome = await send(row)
        if (outcome.kind === 'ok') {
          await putRows([{ ...row, status: 'synced', last_error: null }])
          notify()
          continue
        }

        const attempts = row.attempts + 1
        if (outcome.kind === 'fail') {
          await putRows([{ ...row, status: 'failed', attempts, last_error: outcome.error }])
          notify()
          continue // skip the poisoned row, keep draining the rest
        }

        // retryable: roll back to pending, back off, and stop this pass.
        await putRows([{ ...row, status: 'pending', attempts, last_error: outcome.error }])
        notify()
        scheduleRetry(attempts)
        break
      }
    })
  },
  // One-time housekeeping: drop synced rows the outbox no longer needs.
  onFirstInit: () => { void pruneSynced().then((n) => { if (n > 0) notify() }).catch(() => {}) },
})

export const drain = engine.drain

/** Move every poisoned (`failed`) row back to `pending` and re-drain — the
 *  action behind the "retry failed sales" affordance. */
export async function retryFailedSales(): Promise<void> {
  if ((await retryFailed()) > 0) {
    notify()
    void engine.drain()
  }
}

/** Wire drain triggers once, and kick a boot drain. Idempotent — safe on every mount. */
export function initSync() { engine.init() }

export function stopSync() { engine.stop() }
