import { SignOutBar } from '@acorn/pos/server'
import { requireOwner } from '@acorn/pos/server'
import Link from 'next/link'
import { ChevronRight, ShoppingBag, BarChart3, LayoutList, Tag } from 'lucide-react'

const CARDS = [
  { href: '/pos',                    label: 'POS',           icon: ShoppingBag, hint: 'Table tabs + quick counter sales' },
  { href: '/settings/menu-sections', label: 'Menu sections', icon: LayoutList,  hint: 'POS grouping + display order' },
  { href: '/products',               label: 'Products',      icon: Tag,         hint: 'Menu items, prices, visibility' },
  { href: '/stats',                  label: 'Stats',         icon: BarChart3,   hint: 'POS sales — revenue, COGS, top sellers' },
]

export default async function SettingsPage() {
  await requireOwner()

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <h1 className="text-xl font-semibold mb-4">Settings</h1>

      <ul className="space-y-2">
        {CARDS.map(({ href, label, icon: Icon, hint }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50"
            >
              <div className="w-9 h-9 rounded-full bg-amber-50 flex items-center justify-center shrink-0">
                <Icon size={18} className="text-amber-800" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-stone-800">{label}</p>
                <p className="text-stone-500 text-xs">{hint}</p>
              </div>
              <ChevronRight size={18} className="text-stone-300 shrink-0" />
            </Link>
          </li>
        ))}
      </ul>

      <SignOutBar />
    </div>
  )
}
