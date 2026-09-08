'use client'

import { useMemo, useState, useRef, useEffect, useCallback } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatUSD } from '../../core/money'
import { groupBySection, type SectionRef } from '../../core/flows'
import { menuColor, type MenuColor } from './menuPalette'

export type MenuPickerProduct = {
  id: string
  name: string
  section_id: string | null
  retail_price: number | null
}

const fieldCls = 'rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

/** Cheapest first — so the tap-grid flows low→high across each row, then down.
 *  Unpriced items sort last; equal prices fall back to name for a stable order. */
const byPrice = (a: MenuPickerProduct, b: MenuPickerProduct) =>
  (a.retail_price ?? Infinity) - (b.retail_price ?? Infinity) || a.name.localeCompare(b.name)

/**
 * The POS menu picker: a search box, a horizontal section-tab strip, and a
 * tap-to-add grid showing only the selected section (or flat search results).
 * Shared by the quick-sale cart (PosClient) and the tab detail. Generic over the
 * product shape so each caller passes its own row type + matching onAdd.
 */
export default function MenuPicker<T extends MenuPickerProduct>({
  products, sections, onAdd,
}: {
  products: T[]
  sections: SectionRef[]
  onAdd:    (p: T) => void
}) {
  const [search, setSearch]               = useState('')
  const [activeSection, setActiveSection] = useState('')

  const sectionGroups = useMemo(() => groupBySection(products, sections), [products, sections])
  const q = search.trim().toLowerCase()

  // Always-visible custom scroll indicator for the section strip (native overlay
  // scrollbars auto-hide on macOS/iPad). Tracks the visible fraction + position.
  const stripRef = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ width: number; left: number } | null>(null)
  const syncThumb = useCallback(() => {
    const el = stripRef.current
    if (!el || el.scrollWidth <= el.clientWidth + 1) { setThumb(null); return }
    setThumb({
      width: (el.clientWidth / el.scrollWidth) * 100,
      left:  (el.scrollLeft  / el.scrollWidth) * 100,
    })
  }, [])
  useEffect(() => {
    syncThumb()
    const el = stripRef.current
    if (!el) return
    const ro = new ResizeObserver(syncThumb)
    ro.observe(el)
    // Also observe the pills so a content-width change that leaves the strip's own box unchanged
    // (a late webfont widening the labels) still re-measures the thumb/arrows.
    Array.from(el.children).forEach(c => ro.observe(c))
    let cancelled = false
    document.fonts?.ready?.then(() => { if (!cancelled) syncThumb() })
    return () => { cancelled = true; ro.disconnect() }
  }, [syncThumb, sectionGroups.length, q])
  const searchResults = useMemo(
    () => (q ? products.filter(p => p.name.toLowerCase().includes(q)).sort(byPrice) : []),
    [products, q],
  )
  const activeLabel = sectionGroups.some(g => g[0] === activeSection)
    ? activeSection
    : (sectionGroups[0]?.[0] ?? '')
  const activeIndex = sectionGroups.findIndex(g => g[0] === activeLabel)
  const activeColor = activeIndex >= 0 ? menuColor(activeIndex) : undefined
  const activeItems = [...(sectionGroups.find(g => g[0] === activeLabel)?.[1] ?? [])].sort(byPrice)

  return (
    <div className="space-y-3">
      <input
        type="search"
        value={search}
        onChange={e => setSearch(e.target.value)}
        placeholder="Search the menu…"
        className={`${fieldCls} w-full`}
      />

      {/* section tabs — horizontal scroll (native bar hidden) with a slim scroll indicator
          ABOVE the tabs and ‹ / › arrows flanking them; hidden while searching */}
      {!q && sectionGroups.length > 0 && (
        <div>
          {thumb && (
            <div className="mb-1.5 h-1 rounded-full bg-stone-100" aria-hidden="true">
              <div
                className="h-1 rounded-full bg-stone-300"
                style={{ width: `${thumb.width}%`, marginLeft: `${thumb.left}%` }}
              />
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => stripRef.current?.scrollBy({ left: -180, behavior: 'smooth' })}
              disabled={!thumb || thumb.left <= 1}
              aria-label="Scroll categories left"
              className="shrink-0 grid place-items-center w-8 h-8 rounded-full border border-stone-200 text-stone-500 disabled:opacity-25 active:bg-stone-100"
            >
              <ChevronLeft size={18} />
            </button>
            <div
              ref={stripRef}
              onScroll={syncThumb}
              className="no-scrollbar flex gap-2 overflow-x-auto flex-1"
            >
              {sectionGroups.map(([label], i) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setActiveSection(label)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-sm whitespace-nowrap border ${
                    label === activeLabel
                      ? menuColor(i).tab
                      : 'bg-white text-stone-600 border-stone-200 active:bg-stone-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => stripRef.current?.scrollBy({ left: 180, behavior: 'smooth' })}
              disabled={!thumb || thumb.left + thumb.width >= 99}
              aria-label="Scroll categories right"
              className="shrink-0 grid place-items-center w-8 h-8 rounded-full border border-stone-200 text-stone-500 disabled:opacity-25 active:bg-stone-100"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      )}

      {/* items — flat search results, or just the selected section */}
      {q ? (
        searchResults.length > 0
          ? <Grid items={searchResults} onAdd={onAdd} />
          : <p className="text-stone-400 text-sm">No items match your search.</p>
      ) : sectionGroups.length === 0 ? (
        <p className="text-stone-400 text-sm">No products yet. Add them in Settings → Menu &amp; catalog.</p>
      ) : (
        <Grid items={activeItems} onAdd={onAdd} color={activeColor} />
      )}
    </div>
  )
}

function Grid<T extends MenuPickerProduct>({ items, onAdd, color }: { items: T[]; onAdd: (p: T) => void; color?: MenuColor }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
      {items.map(p => (
        <button
          key={p.id}
          type="button"
          onClick={() => onAdd(p)}
          className={`text-left rounded-xl border px-3 py-2.5 active:brightness-95 ${
            color ? color.card : 'border-stone-200 bg-white hover:border-amber-300'
          }`}
        >
          <span className="block text-sm font-semibold text-stone-800 leading-tight">{p.name}</span>
          <span className={`mt-0.5 block text-sm tabular-nums font-bold ${color ? color.price : 'text-stone-400'}`}>
            {p.retail_price != null ? formatUSD(p.retail_price) : '—'}
          </span>
        </button>
      ))}
    </div>
  )
}
