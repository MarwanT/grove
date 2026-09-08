// Close-conflict marker + predicate.
//
// When a dirty local tab syncs but the server tab was already closed elsewhere (`sync_tab` returns
// 'closed'), the local edit can't apply. The sync engine adopts the server-closed state and stamps
// this sentinel into the tab's `lastError` (see `markClosedElsewhere`). The dismissible "checked out
// on another device" notice is then DERIVED from IndexedDB (`listCloseConflicts`) — so it survives a
// reload — and cleared only when the baker dismisses it (`clearConflict` deletes the phantom tab).
// Deriving from the durable flag also means the notice exists iff the close actually happened: no
// spurious notice when the reconcile was skipped.
import type { LocalTab } from './types'

export type TabConflict = { id: string; label: string }

/** Sentinel written to a tab's `lastError` to mark it "closed on another device, not yet acknowledged". */
export const CLOSED_ELSEWHERE = 'closed-elsewhere'

/** True for a tab reconciled to closed-elsewhere and awaiting the baker's dismissal. Distinct from a
 *  `failed` (poison) tab — this one is `clean` + `closed`, carrying only the sentinel. */
export function isCloseConflict(t: LocalTab): boolean {
  return t.status === 'closed' && t.sync === 'clean' && t.lastError === CLOSED_ELSEWHERE
}
