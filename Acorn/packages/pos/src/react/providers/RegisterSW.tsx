'use client'

import { useEffect } from 'react'

/**
 * Registers the root-scoped service worker (/sw.js) so the app opens offline,
 * and requests persistent storage so the sale outbox survives eviction.
 */
export default function RegisterSW() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      // The worker cannot see NODE_ENV, and inferring "dev" from the hostname was wrong in
      // both directions: it missed the LAN address and tunnel a phone actually uses, and it
      // matched a real deployment served over the shop's own network — which would have
      // stripped /_next/static caching from a production till and killed offline hydration,
      // the one thing this PWA exists for. The build knows; pass it through.
      navigator.serviceWorker
        .register(process.env.NODE_ENV === 'production' ? '/sw.js' : '/sw.js?dev=1', { scope: '/' })
        .catch((e) => console.error('[sw] registration failed', e))
    }
    if (navigator.storage?.persist) void navigator.storage.persist()
  }, [])
  return null
}
