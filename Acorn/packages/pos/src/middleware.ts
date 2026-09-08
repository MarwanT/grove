import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { User } from '@supabase/supabase-js'
import { isTransientAuthError } from './core/auth/transientAuth'

/**
 * The edge auth guard, for a host's `middleware.ts`. Edge-safe by construction (only
 * fetch-based Supabase calls, no Node APIs) — which is why a host must keep the
 * `middleware` file convention: Next 16's `proxy.ts` is Node-only and the Cloudflare
 * adapter cannot deploy it. The deprecation warning Next prints is expected.
 *
 * Three rules a POS depends on:
 *  - "Supabase unreachable" is NOT "signed out": `getUser()` network-validates the
 *    token, so an offline till would otherwise be bounced to the login page.
 *  - `/api/*` answers a real 401 JSON, never an HTML redirect, so the offline outbox
 *    can classify the failure. The sign-out route is exempt (a native form POST that
 *    should land on the login page).
 *  - A non-GET unauthenticated request redirects with 303, or the browser re-POSTs to
 *    the GET-only login page.
 */
export type AuthMiddlewareOptions = {
  loginPath: string
  homePath: string
  /** Reachable without a session. `/auth/confirm` must stay: it establishes the session
   *  from an emailed link. `/reset-password` is deliberately absent — by the time it
   *  renders, `/auth/confirm` has signed the user in. */
  publicPaths?: string[]
  /** Old bookmarks: a path prefix → its replacement (e.g. Mallool's `/today` → `/overview`). */
  legacyRedirects?: Record<string, string>
  signOutPath?: string
}

type CookieToSet = { name: string; value: string; options: Record<string, unknown> }

/** The matcher a host pastes as a literal (Next reads it statically); `assertMiddlewareMatcher` checks they agree. */
export const MIDDLEWARE_MATCHER = ['/((?!_next/static|_next/image|favicon.ico|manifest.json|icons/|sw.js).*)'] as const

export function createAuthMiddleware(opts: AuthMiddlewareOptions) {
  const publicPaths = opts.publicPaths ?? ['/login', '/forgot-password', '/auth/confirm']
  const signOutPath = opts.signOutPath ?? '/api/sign-out'
  const legacy = Object.entries(opts.legacyRedirects ?? {})
  const isPublicPath = (pathname: string) =>
    publicPaths.some(p => pathname === p || pathname.startsWith(`${p}/`))

  return async function middleware(request: NextRequest) {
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

    for (const [from, to] of legacy) {
      if (pathname === from || pathname.startsWith(`${from}/`)) {
        const url = request.nextUrl.clone()
        url.pathname = to + pathname.slice(from.length)
        return NextResponse.redirect(url)
      }
    }

    if (!user && !offline && pathname.startsWith('/api/') && pathname !== signOutPath) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!user && !offline && !isPublicPath(pathname)) {
      return NextResponse.redirect(
        new URL(opts.loginPath, request.url),
        request.method === 'GET' ? undefined : { status: 303 },
      )
    }

    if (user && pathname === opts.loginPath) {
      return NextResponse.redirect(new URL(opts.homePath, request.url))
    }

    return supabaseResponse
  }
}
