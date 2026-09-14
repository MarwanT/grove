'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, ShoppingBag, History, Wallet, BarChart3, Settings } from 'lucide-react'
import { cn } from '@acorn/pos/react'
import type { AppRole } from '@acorn/pos/core/auth'

const NAV = [
  // The overview carries the sign-out bar: without it a cashier has no way to sign out.
  { href: '/overview',    label: 'Home',      icon: Home },
  { href: '/pos',         label: 'POS',       icon: ShoppingBag },
  { href: '/pos/history', label: 'History',   icon: History },
  { href: '/day-close',   label: 'Day close', icon: Wallet },
  { href: '/stats',       label: 'Stats',     icon: BarChart3, ownerOnly: true },
  // Settings is the catalog + config surface — owner only.
  { href: '/settings',    label: 'Settings',  icon: Settings, ownerOnly: true },
]

export default function BottomNav({ role }: { role?: AppRole | null }) {
  const pathname = usePathname()

  return (
    <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 safe-bottom">
      <div className="flex">
        {NAV.filter(n => !n.ownerOnly || role === 'owner').map(({ href, label, icon: Icon }) => {
          const active = href === '/pos' ? pathname === '/pos' : pathname.startsWith(href)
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
