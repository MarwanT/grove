import { LogOut } from 'lucide-react'
import { createServerSupabaseClient } from '@/lib/supabase-server'

/**
 * "Signed in as … / Sign out".
 *
 * Lives on /overview, not only on /settings, because /settings is owner-only — a
 * cashier has no route to it, so putting the only sign-out control there strands them
 * signed in. On a shared till that is not cosmetic: shift change *is* signing out.
 *
 * A native form POST rather than a client handler, so it still works if JS hasn't
 * hydrated — and the middleware already special-cases this route for that reason.
 */
export default async function SignOutBar() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  return (
    <div className="mt-10 pt-4 border-t border-stone-100">
      <p className="text-stone-400 text-xs mb-2">Signed in as {user?.email ?? '—'}</p>
      <form action="/api/sign-out" method="post">
        <button
          type="submit"
          className="flex items-center gap-2 text-red-700 text-sm font-medium px-3 py-2 rounded-lg active:bg-red-50"
        >
          <LogOut size={16} />
          Sign out
        </button>
      </form>
    </div>
  )
}
