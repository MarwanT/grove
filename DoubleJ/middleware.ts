import { createAuthMiddleware } from '@acorn/pos/middleware'

// Edge middleware (auth guard). Intentionally `middleware.ts`, not Next 16's `proxy.ts`:
// proxy.ts is Node-only and the Cloudflare adapter cannot deploy it. The logic lives in
// the package; only the matcher must be a literal here (Next reads it statically), and
// the host contract test asserts it equals MIDDLEWARE_MATCHER.
export default createAuthMiddleware({ loginPath: '/login', homePath: '/pos' })

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|icons/|sw.js).*)'],
}
