import SignOutBar from '@/components/SignOutBar'
import { requireOwner } from '@/lib/auth/guard'
import Link from 'next/link'
import {
  ChevronRight, BookOpen, Users, ShoppingCart, ShoppingBag, BarChart3,
  Receipt, Wheat, Sprout, Store, Croissant, Boxes, Flame, ClipboardList, LayoutList,
} from 'lucide-react'

const CARDS = [
  { href: '/pos',                         label: 'POS',                icon: ShoppingBag,  hint: 'Table tabs + quick counter sales' },
  { href: '/products',                    label: 'Menu & catalog',     icon: Croissant,    hint: 'Produced, assembled & resale products' },
  { href: '/settings/menu-sections',      label: 'Menu sections',      icon: LayoutList,   hint: 'POS grouping + display order' },
  { href: '/production',                  label: 'Production',         icon: Flame,        hint: 'Plan a bake, record it into stock' },
  { href: '/demand',                      label: 'Orders (demand)',    icon: ClipboardList, hint: 'Product orders + subscriptions → what to bake' },
  { href: '/stock',                       label: 'Finished-goods stock', icon: Boxes,      hint: 'On-hand pool + manual count adjustments' },
  { href: '/settings/recipes',            label: 'Recipes',            icon: BookOpen,     hint: 'Inclusions, prices, and locked parts' },
  { href: '/settings/flour-compositions', label: 'Flour compositions', icon: Sprout,       hint: 'Flour mixes used in produced products' },
  { href: '/settings/ingredients',        label: 'Ingredients',        icon: Wheat,        hint: 'Add, rename, set low-stock thresholds' },
  { href: '/settings/additional-costs',   label: 'Additional costs',   icon: Receipt,      hint: 'Gas / overhead per produced unit' },
  { href: '/settings/customers',          label: 'Customers',          icon: Users,        hint: 'Manage weekly subscriptions' },
  { href: '/settings/stores',             label: 'Stores',             icon: Store,        hint: 'Suppliers you buy from' },
  { href: '/receipts',                    label: 'Receipts',           icon: ShoppingCart, hint: 'Store bills → ingredient stock' },
  { href: '/stats',                       label: 'Stats',              icon: BarChart3,    hint: 'POS sales — revenue, COGS, top sellers' },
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
