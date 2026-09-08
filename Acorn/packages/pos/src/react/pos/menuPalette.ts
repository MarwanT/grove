// A fixed color per menu category, picked by the section's index in the strip. The active
// category's tab + its product cards share the color so it's obvious which section you're in.
//
// Class strings are LITERAL (never built from a variable like `bg-${c}-50`) so Tailwind's
// purge keeps them in the build. Brand amber leads; the rest are soft, tap-friendly hues.
export type MenuColor = { tab: string; card: string; price: string }

export const MENU_PALETTE: MenuColor[] = [
  { tab: 'bg-amber-800 text-white border-amber-800',     card: 'border-amber-200 bg-amber-50/60',     price: 'text-amber-800' },
  { tab: 'bg-rose-600 text-white border-rose-600',       card: 'border-rose-200 bg-rose-50/60',       price: 'text-rose-700' },
  { tab: 'bg-emerald-600 text-white border-emerald-600', card: 'border-emerald-200 bg-emerald-50/60', price: 'text-emerald-700' },
  { tab: 'bg-sky-600 text-white border-sky-600',         card: 'border-sky-200 bg-sky-50/60',         price: 'text-sky-700' },
  { tab: 'bg-violet-600 text-white border-violet-600',   card: 'border-violet-200 bg-violet-50/60',   price: 'text-violet-700' },
  { tab: 'bg-orange-600 text-white border-orange-600',   card: 'border-orange-200 bg-orange-50/60',   price: 'text-orange-700' },
  { tab: 'bg-teal-600 text-white border-teal-600',       card: 'border-teal-200 bg-teal-50/60',       price: 'text-teal-700' },
  { tab: 'bg-pink-600 text-white border-pink-600',       card: 'border-pink-200 bg-pink-50/60',       price: 'text-pink-700' },
]

export const menuColor = (index: number): MenuColor =>
  MENU_PALETTE[((index % MENU_PALETTE.length) + MENU_PALETTE.length) % MENU_PALETTE.length]
