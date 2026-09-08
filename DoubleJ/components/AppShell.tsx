import { redirect } from 'next/navigation'
import type { User } from '@supabase/supabase-js'
import { createServerSupabaseClient } from '@/lib/supabase-server'
import { isTransientAuthError } from '@/lib/auth/transientAuth'
import BottomNav from '@/components/BottomNav'
import { currentRole } from '@/lib/auth/guard'

/**
 * The authenticated app shell: guards the route (redirect to /login when
 * signed out) and frames children with the bottom nav. Shared by every
 * route group — (protected), (catalog), (production), … — so the groups
 * stay purely cosmetic (URL-invisible) while getting one consistent chrome.
 */
export default async function AppShell({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabaseClient()

  // Mirror middleware.ts: distinguish "Supabase unreachable" (offline → keep the session and render)
  // from a real logged-out session (→ /login). Without this, an offline SSR render bounced to
  // /login even though the middleware let it through. Real offline navigations are served by the SW
  // cache; this covers the Supabase-degradation case and keeps the two guards consistent.
  let user: User | null = null
  let offline = false
  try {
    const { data, error } = await supabase.auth.getUser()
    user = data.user
    if (!user && error) offline = isTransientAuthError(error)
  } catch {
    offline = true
  }

  if (!user && !offline) redirect('/login')

  // Hide nav entries the role can't open. The guards on those pages are the actual
  // enforcement — this just avoids showing a cashier links that bounce them back.
  // Offline (no verified user) falls back to the least-privileged nav.
  //
  // Deliberately tolerant: if the role lookup fails, the nav quietly shows the
  // least-privileged set rather than throwing, because a nav failure must not take the
  // POS down. Actually *entering* a guarded page raises the real error (requireRole).
  const role = user ? await currentRole() : null

  return (
    <div className="flex flex-col min-h-screen">
      <main className="flex-1 pb-20 overflow-y-auto">
        {children}
      </main>
      <BottomNav role={role} />
    </div>
  )
}
