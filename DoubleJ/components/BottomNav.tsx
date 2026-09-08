'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, ShoppingBag, ClipboardList, Flame, Package, Settings } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AppRole } from '@/lib/auth/roles'

const NAV = [
  { href: '/overview',   label: 'Overview',   icon: LayoutDashboard },
  { href: '/pos',        label: 'POS',        icon: ShoppingBag },
  { href: '/demand',     label: 'Orders',     icon: ClipboardList },
  { href: '/production', label: 'Production', icon: Flame },
  { href: '/stock',      label: 'Stock',      icon: Package },
  // Settings is the whole cost model + config surface — owner only.
  { href: '/settings',   label: 'Settings',   icon: Settings, ownerOnly: true },
]

export default function BottomNav({ role }: { role?: AppRole | null }) {
  const pathname = usePathname()

  return (
    <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 safe-bottom">
      <div className="flex">
        {NAV.filter(n => !n.ownerOnly || role === 'owner').map(({ href, label, icon: Icon }) => {
          const active = pathname.startsWith(href)
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                'flex-1 flex flex-col items-center gap-1 py-3 text-xs font-medium',
                active ? 'text-amber-800' : 'text-stone-400'
              )}
            >
              <Icon size={22} strokeWidth={active ? 2.5 : 1.8} />
              {label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
