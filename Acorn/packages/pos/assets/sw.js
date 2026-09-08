// Acorn POS service worker — rendered into a host's public/sw.js by `acorn-pos sync`.
// Root scope (served from /sw.js). Runtime-caching
// only: it caches by ACTUAL request URL and never enumerates Turbopack's
// content-hashed chunk names — a changed chunk is simply a new URL, so cached
// copies never go stale. The app shell is warmed by visiting a page once while
// online.
//
// Online behaviour is unchanged: navigations are network-first (fresh when
// reachable, cached only as a fallback). Cross-origin requests (Supabase, fonts)
// and /api/* are never intercepted, so the sale outbox always sees real network
// truth. Bump the CACHE version suffix to force a clean slate.

// v3: offline navigate fallback pointed at /pos/tables. That has since become a
// redirect('/pos') — and networkFirst deliberately refuses to cache a redirect, so the
// key was never written and the fallback could never hit. Now /pos, which is the real
// page and is demonstrably in the cache.
// v4: stop caching /_next/static on localhost (see DEV below). The bump matters as
// much as the code change — it evicts the poisoned chunks already sitting in the
// cache from before the fix, which would otherwise keep throwing ChunkLoadError.
// Declared here so the cache name can depend on it; the reasoning is below.
const DEV = new URL(self.location.href).searchParams.get('dev') === '1'

// Dev and production get SEPARATE buckets. The DEV flag below stops /_next/static being
// cached, but navigation HTML is still cached in both modes — and `activate` only evicts
// caches whose name differs from this one. Sharing a name therefore let a dev-era /pos
// shell, full of churning Turbopack chunk URLs, survive a switch to `next start` on the
// same origin and 404 against the prod build: the ChunkLoadError this whole flag exists to
// stop, arriving by the back door. Different names make the switch evict in both directions.
const CACHE = DEV ? '__ACORN_SW_CACHE__-v4-dev' : '__ACORN_SW_CACHE__-v4'

// The header comment's claim that "a changed chunk is simply a new URL, so cached
// copies never go stale" holds in production, where chunk URLs are content-hashed.
// It does NOT hold under `next dev`: Turbopack's HMR client lives at
// /_next/static/chunks/[turbopack]/browser/dev/hmr-client/… and those URLs churn
// per session, so the SW would serve one whose module graph no longer matches and
// the page dies with ChunkLoadError.
//
// Dev is declared by the registration URL (?dev=1 from components/RegisterSW.tsx), not
// guessed from the hostname. A hostname heuristic got it wrong both ways: it missed the LAN
// address or tunnel a phone actually reaches `next dev` on — the device the ChunkLoadError
// fix exists for — and it matched a genuine deployment served over the shop's own network,
// where dropping /_next/static caching would kill offline hydration entirely.
//
// What DEV turns off is only static caching. Navigations and the shell are still cached, so
// install/activate is exercised. Note the consequence: with /_next/static uncached, a dev
// page loaded cold while offline gets HTML and no JS and never hydrates. Exercise the
// outbox by loading online first, then going offline.

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // Never intercept cross-origin (Supabase, fonts CDN, …) — the outbox must see
  // real network success/failure.
  if (url.origin !== self.location.origin) return
  // Never cache API responses — they're dynamic and auth-scoped.
  if (url.pathname.startsWith('/api/')) return

  // App-shell navigations: network-first, fall back to the cached page (then the
  // cached /pos shell) when offline.
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, event))
    return
  }

  // Hashed static assets: stale-while-revalidate. Safe because their URLs change
  // when the content changes — in production. See DEV above for why localhost opts out.
  if (
    (!DEV && url.pathname.startsWith('/_next/static')) ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.json'
  ) {
    event.respondWith(staleWhileRevalidate(req, event))
    return
  }
  // Everything else: let it hit the network untouched.
})

async function networkFirst(req, event) {
  const cache = await caches.open(CACHE)
  try {
    const res = await fetch(req)
    // Only cache genuine page responses. A redirect (e.g. an expired session
    // 307'd to /login) or an error page must NOT overwrite the cached shell —
    // a redirected response also can't satisfy a navigation respondWith, which
    // would break every offline navigation once poisoned.
    //
    // waitUntil, because respondWith settles as soon as `res` is returned and the
    // browser may then kill the worker — a floating cache.put could be terminated
    // mid-write and the offline shell never stored.
    if (res.ok && !res.redirected) event.waitUntil(cache.put(req, res.clone()))
    return res
  } catch {
    const cached = await cache.match(req)
    if (cached) return cached
    const shell = await cache.match('__ACORN_SW_SHELL__')
    if (shell) return shell
    return Response.error()
  }
}

async function staleWhileRevalidate(req, event) {
  const cache = await caches.open(CACHE)
  const cached = await cache.match(req)
  const fetching = fetch(req)
    .then(async (res) => {
      // The put gets its OWN catch: awaited bare, a quota rejection fell through to the
      // outer .catch, `fetching` became null, and the chain discarded a perfectly good
      // response to issue a second network request for the same asset.
      if (res && res.status === 200) { try { await cache.put(req, res.clone()) } catch { /* quota — serve it anyway */ } }
      return res
    })
    .catch(() => null)
  // waitUntil is registered NOW, while the event is still active — the whole revalidation
  // chain, put included. The previous version called it from inside the .then, which on
  // the cache-HIT path runs after respondWith has settled and the event is inactive:
  // InvalidStateError, swallowed by the .catch, and the put floats exactly where the
  // protection was needed (a repeat visit is the common case). Workbox's shape.
  event.waitUntil(fetching)
  return cached || (await fetching) || fetch(req)
}
