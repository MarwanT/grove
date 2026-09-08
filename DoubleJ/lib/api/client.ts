import type { ServerTab } from '@/lib/domain/tabs/serverTab'
import type { CreateMenuSectionInput, UpdateMenuSectionInput } from '@/lib/validators/menuSections'
import type { CreateProductInput, UpdateProductInput } from '@/lib/domain/products/schema'
import type { RecordSaleInput, AmendDayCloseInput } from '@/lib/domain/ledger/schema'
import type {
  OpenTabInput, UpdateTabInput, AddTabItemInput, UpdateTabItemInput, CheckoutTabInput,
  PayTabItemsInput,
} from '@/lib/domain/tabs/schema'

/**
 * Typed fetch wrapper for client → server-route calls.
 *
 * - Centralizes the JSON encoding + Content-Type boilerplate.
 * - Returns a discriminated union so callers handle the failure case in TS.
 *
 * Components call `api.sales.record(...)` instead of constructing fetches
 * by hand — when the validators change, the call sites get a type error.
 */
/** `status` is absent when the request never reached the server (offline, DNS, abort) —
 *  which is how a caller tells "no network" from "the server said no". */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status?: number }

async function reqJson<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  path:   string,
  body?:  unknown,
): Promise<ApiResult<T>> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body:    body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Network error' }
  }
  // `status` on both post-response branches, never on the catch above: the type's whole
  // point is that its ABSENCE means the request never reached the server. Omitting it here
  // made every POST/PATCH/DELETE report a real 401 as indistinguishable from being offline,
  // which is the classification the boot reconcile relies on for the signed-out banner.
  let json: { error?: string; [k: string]: unknown }
  try {
    json = await res.json()
  } catch {
    return { ok: false, error: `HTTP ${res.status}`, status: res.status }
  }
  if (!res.ok) return { ok: false, error: json.error ?? `HTTP ${res.status}`, status: res.status }
  return { ok: true, data: json as T }
}

async function getJson<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Network error' }
  }
  let json: { error?: string; [k: string]: unknown }
  try {
    json = await res.json()
  } catch {
    return { ok: false, error: `HTTP ${res.status}`, status: res.status }
  }
  if (!res.ok) return { ok: false, error: json.error ?? `HTTP ${res.status}`, status: res.status }
  return { ok: true, data: json as T }
}

const postJson   = <T,>(path: string, body: unknown) => reqJson<T>('POST',   path, body)
const patchJson  = <T,>(path: string, body: unknown) => reqJson<T>('PATCH',  path, body)
const deleteJson = <T,>(path: string)                => reqJson<T>('DELETE', path)

export type CreateProductResponse = { productId: string }
export type RecordSaleResponse    = { saleId: string }
export type MenuSectionResponse   = { section: { id: string; code: number; name: string; sort_order: number; archived_at: string | null } }

export const api = {
  menuSections: {
    create: (body: CreateMenuSectionInput)             => postJson<MenuSectionResponse>('/api/menu-sections', body),
    update: (id: string, body: UpdateMenuSectionInput) => patchJson<MenuSectionResponse>(`/api/menu-sections/${id}`, body),
  },
  products: {
    create: (body: CreateProductInput)             => postJson<CreateProductResponse>('/api/products', body),
    update: (id: string, body: UpdateProductInput) => patchJson<{ ok: true }>(`/api/products/${id}`, body),
    delete: (id: string)                           => deleteJson<{ ok: true }>(`/api/products/${id}`),
  },
  tabs: {
    /** Open tabs, for the board's offline reconcile. `no-store` and a caller-supplied signal:
     *  the payload's whole value is being current, so a stalled request must be abortable
     *  rather than left to resolve — it would leave boot pending, and a payload that lands
     *  minutes late is too stale to adopt. (This once justified itself by the tab-sync lock
     *  the reconcile held; the compare-and-swap replaced that lock.) */
    list:       (signal?: AbortSignal)                                     => getJson<ServerTab[]>('/api/tabs', { cache: 'no-store', signal }),
    open:       (body: OpenTabInput)                                       => postJson<{ tabId: string }>('/api/tabs', body),
    update:     (id: string, body: UpdateTabInput)                        => patchJson<{ ok: true }>(`/api/tabs/${id}`, body),
    addItem:    (id: string, body: AddTabItemInput)                       => postJson<{ ok: true }>(`/api/tabs/${id}/items`, body),
    updateItem: (id: string, itemId: string, body: UpdateTabItemInput)   => patchJson<{ ok: true }>(`/api/tabs/${id}/items/${itemId}`, body),
    removeItem: (id: string, itemId: string)                             => deleteJson<{ ok: true }>(`/api/tabs/${id}/items/${itemId}`),
    checkout:   (id: string, body: CheckoutTabInput)                     => postJson<{ saleId: string }>(`/api/tabs/${id}/checkout`, body),
    payItems:   (id: string, body: PayTabItemsInput)                     => postJson<{ saleId: string; tabClosed?: boolean; alreadyRecorded?: boolean }>(`/api/tabs/${id}/pay`, body),
    /** Read-only: was this client-minted sale ever recorded? The Resolve half of a durable
     *  payment attempt — the truth without the charge. */
    payProbe:   (id: string, saleId: string)                             => getJson<{ recorded: boolean; tabClosed?: boolean }>(`/api/tabs/${id}/payments/${saleId}`, { cache: 'no-store' }),
    reopen:     (id: string)                                             => postJson<{ ok: true }>(`/api/tabs/${id}/reopen`, {}),
  },
  sales: {
    record:    (body: RecordSaleInput)              => postJson<RecordSaleResponse>('/api/sales', body),
    amendTip:  (id: string, tipUsd: number)         => patchJson<{ ok: true }>(`/api/sales/${id}/tip`, { tipUsd }),
    amendDate: (id: string, occurredAt: string)     => patchJson<{ ok: true }>(`/api/sales/${id}/date`, { occurredAt }),
  },
  dayCloses: {
    review: (id: string, reviewed: boolean) => patchJson<{ ok: true }>(`/api/day-closes/${id}`, { reviewed }),
    amend:  (id: string, body: AmendDayCloseInput) => patchJson<{ ok: true; dayCloseId: string }>(`/api/day-closes/${id}`, body),
  },
}
