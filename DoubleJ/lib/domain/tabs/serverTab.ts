import { z } from 'zod'

/**
 * The shape `GET /api/tabs` returns — i.e. what `lib/domain/tabs/service.ts:listOpenTabs`
 * produces, embedded items included.
 *
 * It lives in the domain rather than in the POS offline store because both the shared API
 * client and the store need it, and CLAUDE.md's dependency rule points inward only: shared
 * infrastructure like `lib/api/client.ts` must not reach into `lib/features/pos` for the
 * shape of a server response. `eslint.config.mjs` now enforces that for `lib/api/**`.
 */
export type ServerTab = {
  id: string; label: string; status: string; note: string | null; sale_id: string | null
  opened_at: string; closed_at: string | null
  tab_items: {
    id: string
    product_id: string | null
    label: string | null
    qty: number
    unit_price_usd: number | null
    delivered_qty: number | null
    product: { name: string } | null
  }[]
}

/**
 * Runtime validation for that payload. The API client's `getJson<ServerTab[]>` is a blind
 * cast, and `hydrateTabs` coerces with `Number()` — so a row missing `qty` (an edited
 * embed select, a proxy truncation) would write `Number(undefined)` = NaN straight into
 * IndexedDB: exactly the poison the whole num()/payloadProblem apparatus exists to keep
 * out, planted by the one entry point for unvalidated network data. The board safeParses
 * the 200 body against this and treats a failure like any other malformed server response
 * (banner, keep running on IndexedDB) instead of adopting it.
 *
 * JSON cannot carry NaN/Infinity (both serialise to null), so z.number() is a complete
 * finiteness check here.
 */
export const serverTabsSchema = z.array(z.object({
  id:        z.string().uuid(),
  label:     z.string(),
  status:    z.enum(['open', 'closed', 'void']),
  note:      z.string().nullable(),
  sale_id:   z.string().uuid().nullable(),
  opened_at: z.string(),
  closed_at: z.string().nullable(),
  tab_items: z.array(z.object({
    id:             z.string().uuid(),
    product_id:     z.string().uuid().nullable(),
    label:          z.string().nullable(),
    qty:            z.number(),
    unit_price_usd: z.number().nullable(),
    delivered_qty:  z.number().nullable(),
    product:        z.object({ name: z.string() }).nullable(),
  })).default([]),
}))
