'use client'

import { useEffect, useRef } from 'react'

/**
 * Wire an in-app "layer" (a view opened via local state, not a route — so it stays
 * offline-first) to the browser Back button. When `open` turns true, push one history
 * entry; a Back press (popstate) runs `onClose`. Closing the layer in-app instead pops
 * that entry so the history stack stays in sync. Layers must close last-in-first-out —
 * here they do: the quick-sale cart and an open tab each sit directly on the board.
 *
 * The pop-on-close lives in the effect BODY's `open=false` branch, which runs only when the
 * layer is closed in-app (a re-render with `open` flipped false) — never on a route navigation,
 * which unmounts the component and runs ONLY the cleanup. That's the fix for the back-button
 * bounce: a BottomNav <Link> tap used to trip the cleanup's history.back() and land the user
 * back on /pos (eating the tap). Now navigation just leaves the pushed entry (harmless — the new
 * route sits on top), and only an in-app close pops.
 */
export function usePosBack(open: boolean, onClose: () => void) {
  const viaPop     = useRef(false)
  const pushed     = useRef(false)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })

  useEffect(() => {
    if (!open) {
      // Layer closed in-app (this branch never runs on unmount): pop the entry we pushed, unless
      // a Back press already popped it (viaPop).
      if (pushed.current && !viaPop.current) { pushed.current = false; window.history.back() }
      return
    }
    viaPop.current = false
    pushed.current = true
    window.history.pushState({ posLayer: true }, '')
    const onPop = () => { viaPop.current = true; pushed.current = false; onCloseRef.current() }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [open])
}
