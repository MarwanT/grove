// IndexedDB (via `idb`) for the offline POS. Database named by the host (`brand.idbName`):
//   outbox     — append-only sale queue (quick-sale offline).
//   tabs       — local-first table tabs (source of truth while offline).
//   reference  — cached menu (products + sections) so an offline-opened tab has a menu.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { OutboxRow, LocalTab, ReferenceBlob } from './types'
import { getClientConfig } from '../config'

/** Read at open time, never at module load: the provider sets the config during its render. */
const dbName = () => getClientConfig().brand.idbName
// v3 bought nothing: IndexedDB records are schemaless, so `deliveredQty` needed no store or
// index change, and the v3 upgrade branch is empty. The bump is what makes a blocked upgrade
// possible at all, and therefore the sole reason setOnDbBlocked/blockedSeen and the banner
// exist — it should have stayed at 2.
//
// It stays at 3 anyway, and must NOT be lowered: devices that have already opened v3 (every
// dev browser) would get a VersionError from openDB and a dead POS until site data is
// cleared. Reverting costs real breakage to undo a cost already paid. Worth remembering the
// next time a version bump looks free — after it ships, it is one-way.
const DB_VERSION = 3

interface PosDB extends DBSchema {
  // Append-only sale queue. PK is auto-increment `seq`; `id` (client UUID) is unique.
  outbox: {
    key: number
    value: OutboxRow
    indexes: { by_status: string; by_id: string }
  }
  // Local tabs, keyed by client UUID. Drain oldest dirty first via `by_updated`.
  tabs: {
    key: string
    value: LocalTab
    indexes: { by_status: string; by_sync: string; by_updated: string }
  }
  // Singleton reference blobs keyed by 'products' | 'sections'.
  reference: {
    key: string
    value: ReferenceBlob
  }
}

let dbPromise: Promise<IDBPDatabase<PosDB>> | null = null

/**
 * Set by the UI so a blocked upgrade can be explained instead of just hanging.
 *
 * `blockedSeen` is what makes that reliable. getDB() is first called from TabSyncProvider
 * and OutboxProvider, which sit in the ROOT layout and therefore run on every route —
 * long before TablesBoard (the only subscriber) mounts. A block firing on /orders used to
 * find `onBlocked` null and drop the message for good: `dbPromise` is memoized and stays
 * pending, so openDB is never called again and `blocked` never fires a second time. The
 * board then rendered an empty list forever with no banner — the exact silent hang this
 * mechanism exists to remove. Latching the fact and replaying it on subscribe fixes that,
 * and survives the board unmounting and remounting.
 */
let onBlocked: (() => void) | null = null
let blockedSeen = false
export function setOnDbBlocked(fn: (() => void) | null) {
  onBlocked = fn
  if (fn && blockedSeen) fn()
}

/**
 * Open (and on first use, upgrade) the local store.
 *
 * Deliberately small. An earlier version carried a whole connection-lifecycle protocol —
 * a blocked-timeout race, an orphan-connection reaper, closeDB(), a `closing` latch, and a
 * blocking() handler that closed the database out from under in-flight callers. It was
 * written for a scenario never actually observed here (two windows straddling a version
 * bump), was never covered by a test, and across three review rounds every one of its
 * revisions introduced defects worse than the hang it guarded: a poisoned latch that made
 * closeDB a permanent no-op, a reopen loop that re-blocked the upgrade it had just yielded
 * for, an unreachable orphan connection that blocked all future bumps, and mid-transaction
 * closes that made unrelated taps fail silently. It was, by some distance, the largest
 * source of bugs on this branch.
 *
 * What replaces it: `blocked` tells the UI, which can say something a person can act on.
 * A blocked upgrade still waits — but waiting with an explanation is the honest behaviour,
 * and it is what the machinery achieved on its good days anyway.
 */
export function getDB(): Promise<IDBPDatabase<PosDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PosDB>(dbName(), DB_VERSION, {
      // Version-guarded so a v1 device (with data) doesn't re-create `outbox`.
      // A fresh install runs every block (oldVersion === 0).
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          const outbox = db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true })
          outbox.createIndex('by_status', 'status')
          outbox.createIndex('by_id', 'id', { unique: true })
        }
        if (oldVersion < 2) {
          const tabs = db.createObjectStore('tabs', { keyPath: 'id' })
          tabs.createIndex('by_status', 'status')
          tabs.createIndex('by_sync', 'sync')
          tabs.createIndex('by_updated', 'updatedAt')
          db.createObjectStore('reference', { keyPath: 'key' })
        }
        // v3 adds `deliveredQty` to tab items and deliberately has NO migration step.
        //
        // A backfill lived here and was deleted: an errored IDB request aborts the
        // versionchange transaction whatever the code around it does, the version then
        // stays at 2, and the next open replays the identical failing upgrade — a
        // permanent brick over one bad row, with no in-app way out. It bought nothing to
        // begin with, because every reader goes through `servedOf`, which already treats a
        // missing or poisoned count as 0. Absent data that reads correctly beats a tidy-up
        // that can take the whole local store with it.
      },
      // Another window holds the previous version open. We do not try to resolve it from
      // here — only the user can close that window — but they can be told.
      blocked() { blockedSeen = true; onBlocked?.() },
    // The open succeeded, so whatever blocked it is over — drop the latch, or every later
    // subscriber is told the database is blocked when it is not. TablesBoard re-subscribes
    // on each boot-effect run, so a resolved block otherwise flashed its banner on every
    // refresh for the life of the page.
    }).then((db) => { blockedSeen = false; return db })
    // Clear on failure so a retry reopens rather than replaying the same rejection — and
    // drop the latch too: a blocked-then-FAILED open otherwise leaves blockedSeen true
    // forever, telling every later subscriber another window is open when the actual
    // problem is something else entirely. Nothing is lost by clearing — if the block
    // persists, the retry's own `blocked` event re-latches it.
    .catch((e) => { blockedSeen = false; dbPromise = null; throw e })
  }
  return dbPromise
}

