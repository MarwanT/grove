// The append-only sale outbox. Enqueue resolves ONLY once the write is durably
// committed, so a crash between "rung up" and "persisted" cannot lose a sale.
import { getDB } from './db'
import type { OutboxRow, OutboxStatus } from './types'
import { recordSaleSchema, type RecordSaleInput } from '@/lib/domain/ledger/schema'
import { translateSaleIssue } from './translateSaleIssue'

export type EnqueueResult =
  | { ok: true; row: OutboxRow }
  | { ok: false; message: string }

/**
 * Append a sale to the outbox — AFTER the schema says the server would take it.
 *
 * The dry-run is the outbox's copy of tabs §1 (validity has one source, enforced at
 * entry): the queue used to store whatever the cart handed it, flash "Sale recorded",
 * and discover the refusal server-side — a 400 that poisoned the row behind a success
 * message, with Retry re-failing it forever. Now a bad payload is refused HERE, named
 * for the cashier, and nothing is stored. The stored payload is the PARSED output
 * (the note arrives trimmed) with the id re-stamped over it: `id` is `.optional()` in
 * the schema, and an id-less payload would let the server mint a fresh id per retry —
 * a double-posted sale on retry-after-lost-response.
 *
 * `lineNames` is display metadata persisted OUTSIDE the payload (which stays exactly
 * what the server receives): the needs-attention strip must name the offending line,
 * and the headline failure is precisely a hard-deleted product whose name no catalog
 * lookup can recover.
 */
export async function enqueueSale(input: RecordSaleInput, lineNames: string[] = []): Promise<EnqueueResult> {
  const id = input.id ?? crypto.randomUUID()
  const parsed = recordSaleSchema.safeParse({ ...input, id })
  if (!parsed.success) {
    return { ok: false, message: translateSaleIssue(parsed.error.issues[0], lineNames) }
  }
  const row: OutboxRow = {
    id,
    status: 'pending',
    attempts: 0,
    last_error: null,
    enqueued_at: new Date().toISOString(),
    payload: { ...parsed.data, id },
    lineNames,
  }
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  const seq = (await tx.store.add(row)) as number // autoIncrement assigns seq
  await tx.done // durable commit before we return
  return { ok: true, row: { ...row, seq } }
}

export async function listByStatus(status: OutboxStatus): Promise<OutboxRow[]> {
  const db = await getDB()
  return db.getAllFromIndex('outbox', 'by_status', status)
}

export async function countByStatus(status: OutboxStatus): Promise<number> {
  const db = await getDB()
  return db.countFromIndex('outbox', 'by_status', status)
}

/** Overwrite rows by `seq` in one transaction (status transitions live here). */
export async function putRows(rows: OutboxRow[]): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  for (const r of rows) await tx.store.put(r)
  await tx.done
}

/**
 * Reset rows orphaned mid-drain (`syncing`) back to `pending`. Runs on boot: a
 * row is left `syncing` only if the tab died after we marked it but before the
 * POST resolved — re-draining is safe because record_sale is idempotent on `id`.
 * Returns how many were reset.
 */
export async function resetOrphans(): Promise<number> {
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  let n = 0
  for await (const cursor of tx.store.index('by_status').iterate('syncing')) {
    await cursor.update({ ...cursor.value, status: 'pending' })
    n++
  }
  await tx.done
  return n
}

/**
 * Delete `synced` rows older than `maxAgeMs` (default 7 days) so the append-only
 * outbox doesn't grow without bound (persistent storage blocks eviction). Synced
 * rows are already server-acknowledged, so dropping them loses nothing. A row with
 * an unparseable timestamp is kept. Returns how many were deleted.
 */
export async function pruneSynced(maxAgeMs = 7 * 24 * 60 * 60 * 1000): Promise<number> {
  const db = await getDB()
  const cutoff = Date.now() - maxAgeMs
  const tx = db.transaction('outbox', 'readwrite')
  let n = 0
  for await (const cursor of tx.store.index('by_status').iterate('synced')) {
    const t = Date.parse(cursor.value.enqueued_at)
    if (Number.isFinite(t) && t < cutoff) {
      await cursor.delete()
      n++
    }
  }
  await tx.done
  return n
}

/**
 * Flip every poisoned (`failed`) row back to `pending` so the next drain
 * re-attempts it — the queue-wide primitive. Returns how many were re-queued.
 */
export async function retryFailed(): Promise<number> {
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  let n = 0
  for await (const cursor of tx.store.index('by_status').iterate('failed')) {
    await cursor.update({ ...cursor.value, status: 'pending', last_error: null })
    n++
  }
  await tx.done
  return n
}

/**
 * Re-queue ONE failed row — the strip's per-row Retry. Deliberately not the
 * queue-wide sweep above: a per-row button built on that would re-queue the
 * neighbor the cashier meant to discard, and a pending row refuses discard.
 * Returns whether the row was re-queued (false: not found or not failed).
 */
export async function retryFailedOne(seq: number): Promise<boolean> {
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  const row = await tx.store.get(seq)
  const ok = !!row && row.status === 'failed'
  if (ok) await tx.store.put({ ...row, status: 'pending', last_error: null })
  await tx.done
  return ok
}

/**
 * Delete ONE failed row — the deliberate exit for a sale the server can never take
 * (or that the cashier decides to abandon). Only `failed` rows qualify: pending and
 * syncing rows are live money in flight, and synced rows are history for pruneSynced.
 * The caller confirms with the cashier first — the sale was never recorded
 * server-side, and discarding loses it. Returns whether a row was deleted.
 */
export async function discardFailed(seq: number): Promise<boolean> {
  const db = await getDB()
  const tx = db.transaction('outbox', 'readwrite')
  const row = await tx.store.get(seq)
  const ok = !!row && row.status === 'failed'
  if (ok) await tx.store.delete(seq)
  await tx.done
  return ok
}
