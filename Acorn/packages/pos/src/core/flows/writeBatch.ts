/**
 * When may "Couldn't save that" be shown, and when may it be taken down?
 *
 * Pure, and it owns BOTH decisions, because the two bugs here were ordering bugs in opposite
 * directions and neither is visible from a single write:
 *
 *  1. Retract on any success. Tap two lines quickly, let the first fail and the second (still
 *     in flight) succeed, and the slower success cleared the faster failure's banner a frame
 *     after it appeared — the tap that genuinely did not persist looked like it had.
 *  2. Let only the newest write speak. That fixed (1) by ignoring stale handlers, but it
 *     ignored their failures too: with a second write already started, a genuine failure of
 *     the first was silently swallowed and no banner appeared at all.
 *
 * The rule with neither hole is a batch: writes that overlap in time settle together, a
 * failure anywhere in the batch always speaks, and only a batch that finishes CLEAN retracts.
 * A write starting from idle opens a fresh batch, so the next good tap after a transient blip
 * still clears the message.
 *
 * Returning the action rather than a predicate is deliberate: if the caller decided when to
 * show, the "a failure always speaks" half would live outside the tested unit — which is
 * exactly where hole (2) hid.
 */
export type WriteBatch = { pending: number; failed: boolean }

export type BannerAction = 'show' | 'clear' | 'leave'

export const idleBatch: WriteBatch = { pending: 0, failed: false }

/** A write begins. From idle this opens a new batch, forgetting the last one's failure. */
export function startWrite(b: WriteBatch): WriteBatch {
  return b.pending === 0 ? { pending: 1, failed: false } : { pending: b.pending + 1, failed: b.failed }
}

/**
 * A write ends. A failure marks the whole batch — one lost edit is enough — and always shows.
 * A success retracts only once every overlapping write has landed, all of them cleanly.
 */
export function settleWrite(b: WriteBatch, ok: boolean): { batch: WriteBatch; action: BannerAction } {
  const batch: WriteBatch = { pending: Math.max(0, b.pending - 1), failed: b.failed || !ok }
  if (!ok) return { batch, action: 'show' }
  return { batch, action: batch.pending === 0 && !batch.failed ? 'clear' : 'leave' }
}
