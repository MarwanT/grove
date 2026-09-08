// Edge middleware (auth guard). NOTE: this is intentionally `middleware.ts`, not the
// newer Next 16 `proxy.ts`. A `proxy.ts` is hard-wired to the Node.js runtime, which the
// Cloudflare/OpenNext adapter does not support; `middleware.ts` compiles to the Edge
// runtime that the Worker deployment requires. The logic below is fully edge-safe
// (only fetch-based Supabase calls, no Node APIs). Next logs a deprecation warning for
// the `middleware` filename — that's expected and harmless here.
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { User } from '@supabase/supabase-js'
import { isTransientAuthError } from '@/lib/auth/transientAuth'

type CookieToSet = { name: string; value: string; options: Record<string, unknown> }

// Reachable without a session. `/auth/confirm` MUST be here: it is the route that
// establishes the session from an emailed recovery link, so guarding it would bounce
// the user to /login before the token could ever be verified. `/reset-password` is
// deliberately absent — by the time it renders, /auth/confirm has signed the user in.
const PUBLIC_PATHS = ['/login', '/forgot-password', '/auth/confirm']

const isPublicPath = (pathname: string) =>
  PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(`${p}/`))

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            supabaseResponse.cookies.set(name, value, options as any)
          )
        },
      },
    }
  )

  // getUser() network-validates the token with Supabase. When the POS runs offline
  // (page on localhost, Supabase remote) that call fails — which is NOT the same as
  // "logged out". Distinguish a network/retryable failure (offline → keep the existing
  // session, don't bounce to /login) from a real auth failure (redirect as before).
  let user: User | null = null
  let offline = false
  try {
    const { data, error } = await supabase.auth.getUser()
    user = data.user
    if (!user && error) offline = isTransientAuthError(error)
  } catch {
    offline = true   // getUser threw (couldn't reach Supabase at all) → treat as offline
  }
  const { pathname } = request.nextUrl

  // Backward-compat: old bookmarks to /today land on /overview.
  if (pathname === '/today' || pathname.startsWith('/today/')) {
    const url = request.nextUrl.clone()
    url.pathname = pathname.replace(/^\/today/, '/overview')
    return NextResponse.redirect(url)
  }

  // API routes answer with a real 401 rather than an HTML login redirect, so
  // fetch callers (incl. the offline sale outbox) can classify auth failures
  // instead of choking on a 200 login page. `/api/sign-out` is exempt: it's a
  // native form POST, so an already-expired session should land on /login
  // (below), not read back a raw 401 JSON body.
  if (!user && !offline && pathname.startsWith('/api/') && pathname !== '/api/sign-out') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!user && !offline && !isPublicPath(pathname)) {
    // A non-GET unauth request (only the exempted /api/sign-out POST reaches here)
    // must redirect POST→GET with 303, or the default 307 makes the browser
    // re-POST to the GET-only /login page (405). GET navigations are unaffected.
    return NextResponse.redirect(
      new URL('/login', request.url),
      request.method === 'GET' ? undefined : { status: 303 },
    )
  }

  if (user && pathname === '/login') {
    return NextResponse.redirect(new URL('/overview', request.url))
  }

  return supabaseResponse
}

export const config = {
  // `sw.js` is excluded so the service-worker script isn't guarded/redirected;
  // static + PWA assets (manifest, icons) are excluded for the same reason.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|icons/|sw.js).*)'],
}
