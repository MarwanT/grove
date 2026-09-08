/**
 * The board's one-slot problem banner, and the rule for when boot may touch it.
 *
 * One slot, three sources; the whole contract is that each source is retracted only by a
 * success of the SAME KIND — the round-11 regression was a signed-out message wiped by the
 * very next successful IndexedDB read, which proves nothing about the server.
 *   read   — boot, a blocked upgrade, a failing refresh. Retracted by a successful read.
 *   write  — a write IndexedDB refused. Reads keep working on a full device, so only a
 *            successful write retracts it.
 *   server — the reconcile was refused or unusable. Only a successful reconcile retracts it.
 */
export type DbError = { message: string; source: 'read' | 'write' | 'server' }

/** How the boot reconcile ended.
 *  applied — the server answered with a payload that validated; hydrate ran.
 *  auth    — 401/403: the session is gone.
 *  server  — the server misbehaved: a body that failed validation, or a 5xx.
 *  silent  — never reached the server (offline, abort): deliberately quiet. */
export type ReconcileOutcome = 'applied' | 'auth' | 'server' | 'silent'

/**
 * Pure, because its previous form — `setDbError(bootError ?? clearUpdater)` — broke the
 * contract in both directions at once: the bootError branch replaced state unconditionally
 * (clobbering a standing write-sourced "your tab was never saved"), and the clear branch
 * treated a merely SKIPPED reconcile as a server success (an offline boot wiped the
 * signed-out banner while every edit queued unsent).
 *
 * `localTabCount` feeds the one exception to silent-stays-silent: with the board no longer
 * SSR-ing open tabs, the reconcile is a fresh device's ONLY source — an empty board that
 * silently hides live tables invites duplicate tabs, so that case speaks.
 */
export function nextDbError(
  prev: DbError | null, outcome: ReconcileOutcome, localTabCount: number,
): DbError | null {
  // A write failure outranks anything boot could say: it names an edit that was LOST, and
  // no reconcile outcome — good or bad — makes that untrue.
  if (prev?.source === 'write') return prev
  switch (outcome) {
    case 'auth':    return { message: 'Signed out — sign in to sync tables.', source: 'server' }
    case 'server':  return { message: "Couldn't read tables from the server.", source: 'server' }
    case 'applied': return null   // a real server success retracts read- and server-sourced messages
    case 'silent':
      if (localTabCount === 0) {
        return { message: "Couldn't reach the server — this device has no saved tables yet.", source: 'server' }
      }
      // A skipped reconcile proves nothing about the server: retract only the read source
      // (boot's local reads did succeed); a standing signed-out banner stays up.
      return prev?.source === 'read' ? null : prev
  }
}

/** The blocked-upgrade banner: another window of this app holds the database open. */
export const windowLockMessage = (brandName: string) =>
  `Another ${brandName} window is open. Close it, then reload this one.`
