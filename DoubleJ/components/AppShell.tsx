import { requireSession, currentRole } from '@acorn/pos/server'
import BottomNav from '@/components/BottomNav'

/**
 * The authenticated app shell: the session guard (offline-tolerant, in the package)
 * and the host's chrome around every POS page.
 */
export default async function AppShell({ children }: { children: React.ReactNode }) {
  const { user } = await requireSession()
  // Hide nav entries the role can't open; the page guards are the enforcement. A failed
  // lookup shows the least-privileged nav rather than taking the POS down.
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
