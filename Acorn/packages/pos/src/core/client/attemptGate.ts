import { getLocal, ATTEMPT_EDIT_MSG } from '../offline/tabsStore'
import type { LocalTab } from '../offline/types'

/**
 * The bill view's edit gate (round 23 M1) — the SERVER-mutator sibling of the store's
 * editGate. The bill view's edits are api.tabs.* calls the store never sees, and
 * `pay.unresolved` is React state seeded at mount and refreshed only by THIS window's
 * notify() — a detail page mounted before the attempt was born never learns of it (the
 * round-19 staleness, verbatim). The only honest check is a FRESH read of the row at
 * tap time; the fail-closed race is confirmCheckout's round-16 precedent, now owned
 * here so every caller shares one read, one timer, one pair of sentences.
 *
 * Returns the ROW on ok so checkout can answer its sync question from the SAME read
 * (a second racee would mean two 8s timers and a TOCTOU gap between the answers).
 *
 * The census this gate closes (also recorded in invariants §7) is now ONE place: the
 * client API's tab mutators run it themselves (`gated` in ./api.ts), so no surface can
 * answer privately. `api.census.test.ts` pins which calls are gated and which never may be.
 */
export const GATE_FAIL_CLOSED_MSG =
  "Couldn't check this device's local copy of the table — reload the page and try again."

/** The checkout's second device-truth question, answered from the SAME read as the attempt. */
export const UNSYNCED_LOCAL_MSG =
  'This table has unsynced changes on this device — open it on the Tables board and let them sync first.'

export type AttemptGateResult =
  | { ok: true; local: LocalTab | undefined }
  | { ok: false; message: string }

export async function attemptGate(tabId: string, timeoutMs = 8000): Promise<AttemptGateResult> {
  // 8s, not a hair-trigger: with the page's mount-time getDB warm, only a BLOCKED
  // upgrade (or a genuinely broken store) gets near this — a slow device does not.
  // FAIL CLOSED on any doubt: an unreadable local copy proves nothing about the
  // attempt it may hold, and "proceed anyway" is the silent double-charge this gate
  // exists to stop. The timer is cleared so each tap doesn't leak one.
  let timer: ReturnType<typeof setTimeout> | undefined
  const local = await Promise.race([
    getLocal(tabId),
    new Promise<'timeout'>(res => { timer = setTimeout(() => res('timeout'), timeoutMs) }),
  ]).catch(() => 'error' as const)
  clearTimeout(timer)
  if (local === 'timeout' || local === 'error') {
    return { ok: false, message: GATE_FAIL_CLOSED_MSG }
  }
  // The one rule, in the one place: an unresolved attempt owns the row — no server
  // edit may land while the local mirror is frozen (the post-resolve push would
  // silently revert it). A never-hydrated device (no row) passes, like checkout's
  // `local &&` guard always has.
  if (local?.paymentAttempt) {
    return { ok: false, message: ATTEMPT_EDIT_MSG }
  }
  return { ok: true, local }
}
