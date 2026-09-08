'use client'

import { useState } from 'react'
import { GitMerge } from 'lucide-react'
import MergeDialog from './MergeDialog'
import type { CustomerKind } from '@/lib/types'
import type { CustomerRefRow } from '@/lib/queries/reference'

export default function MergeButton({
  source, candidates,
}: {
  source: {
    id: string; code: number; name: string
    phone: string | null; email: string | null; address: string | null
    notes: string | null; kind: CustomerKind
  }
  candidates: CustomerRefRow[]
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 active:text-stone-800"
      >
        <GitMerge size={14} /> Merge into…
      </button>
      {open && (
        <MergeDialog
          source={source}
          customers={candidates}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
