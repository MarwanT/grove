// Online/offline helper with a deterministic test seam so the Chrome
// verification harness can simulate airplane mode without real network control.

declare global {
  interface Window {
    __posForceOffline?: boolean
  }
}

/** True when the test harness has forced offline mode. */
export function forcedOffline(): boolean {
  return typeof window !== 'undefined' && window.__posForceOffline === true
}

/** Real connectivity, overridable by the force-offline test seam. */
export function isOnline(): boolean {
  if (forcedOffline()) return false
  return typeof navigator === 'undefined' ? true : navigator.onLine
}
