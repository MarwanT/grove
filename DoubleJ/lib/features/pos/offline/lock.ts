// Cross-tab single-flight for the sync engines. Both drains run in every open browser
// tab over the same IndexedDB; without coordination two tabs drain a queue concurrently
// (duplicate POSTs, one tab's orphan-reset stealing another tab's in-flight row). The Web
// Locks API lets exactly one tab hold a queue's drain lock at a time; `ifAvailable: true`
// means a second tab *skips* its pass rather than queueing behind the leader. If the leader
// tab closes or crashes the lock auto-releases, so the next tab takes over — no stall.
// Falls back to running `fn` directly where Web Locks is unavailable (older browsers /
// insecure contexts), degrading to today's per-tab behavior.
export async function withDrainLock(name: string, fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks?.request) { await fn(); return }
  await locks.request(name, { ifAvailable: true }, async lock => {
    if (!lock) return   // another tab already holds it — skip this pass
    await fn()
  })
}

/** The tab drain's lock name. A queueing variant lived here for the board's reconcile;
 *  the reconcile now uses a compare-and-swap instead of a lock, so it is gone. */
export const TAB_SYNC_LOCK = 'pos-tab-sync'
