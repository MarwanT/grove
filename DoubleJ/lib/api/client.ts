import type { CreateReceiptInput } from '@/lib/validators/receipts'
import type { ServerTab } from '@/lib/domain/tabs/serverTab'
import type { CreateStoreInput, UpdateStoreInput } from '@/lib/validators/stores'
import type { CreateMenuSectionInput, UpdateMenuSectionInput } from '@/lib/validators/menuSections'
import type { CreateProductInput, UpdateProductInput } from '@/lib/domain/products/schema'
import type { StockAdjustmentInput } from '@/lib/domain/inventory/schema'
import type { PlanBakeInput, UpdateBakePlanInput, RecordProductionInput } from '@/lib/domain/production/schema'
import type { CreateDemandOrderInput, UpdateDemandOrderInput, PullSubscriptionsInput, MarkMissingInput } from '@/lib/domain/orders/schema'
import type { RecordSaleInput } from '@/lib/domain/ledger/schema'
import type {
  OpenTabInput, UpdateTabInput, AddTabItemInput, UpdateTabItemInput, CheckoutTabInput,
  PayTabItemsInput,
} from '@/lib/domain/tabs/schema'
import type { CreateIngredientInput, UpdateIngredientInput } from '@/lib/validators/ingredients'
import type { CreateCustomerInput, UpdateCustomerInput, MergeCustomersInput } from '@/lib/validators/customers'
import type { CreateRecipeInput, UpdateRecipeInput } from '@/lib/validators/recipes'
import type {
  CreateFlourCompositionInput, UpdateFlourCompositionInput,
} from '@/lib/validators/flourCompositions'
import type {
  CreateAdditionalCostInput, UpdateAdditionalCostInput,
} from '@/lib/validators/additionalCosts'
import type {
  CreateSubscriptionInput, UpdateSubscriptionInput,
} from '@/lib/validators/customerSubscriptions'
import type { AmendDayCloseInput } from '@/lib/domain/ledger/schema'
import type { CustomerKind } from '@/lib/types'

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

export type CreateReceiptResponse    = { receiptId: string; itemCount: number }
export type CreateProductResponse    = { productId: string }
export type StockAdjustResponse      = { movementId: string }
export type CreateDemandOrderResponse = { orderId: string }
export type PullSubscriptionsResponse = { orderCount: number }
export type RecordSaleResponse        = { saleId: string }
export type StoreResponse            = { store: { id: string; code: number; name: string; archived_at: string | null } }
export type MenuSectionResponse      = { section: { id: string; code: number; name: string; sort_order: number; archived_at: string | null } }
export type CreateIngredientResponse = { ingredient: { id: string; name: string; low_stock_threshold_g: number | null } }
export type AdditionalCostResponse  = {
  row: { id: string; label: string; amount_per_loaf: number; displayed: boolean; role: string }
}
export type SubscriptionResponse    = {
  line: {
    id: string; customer_id: string; default_type: string
    default_flour_composition_id: string | null; default_recipe_id: string | null
    default_product_id: string | null; default_quantity: number
    active: boolean; note: string | null
  }
}
export type CustomerResponse        = {
  customer: {
    id: string; code: number; name: string
    phone: string | null; email: string | null; address: string | null
    notes: string | null; kind: CustomerKind
    archived_at: string | null; merged_into: string | null
  }
}
export type RecipeResponse          = {
  recipe: {
    id: string; code: number; name: string
    default_price: number | null; wholesale_price: number | null
    archived_at: string | null
  }
}
export type FlourCompositionResponse = {
  flourComposition: {
    id: string; code: number; name: string; archived_at: string | null
  }
}

export const api = {
  stores: {
    create: (body: CreateStoreInput)             => postJson<StoreResponse>('/api/stores', body),
    update: (id: string, body: UpdateStoreInput) => patchJson<StoreResponse>(`/api/stores/${id}`, body),
  },
  menuSections: {
    create: (body: CreateMenuSectionInput)             => postJson<MenuSectionResponse>('/api/menu-sections', body),
    update: (id: string, body: UpdateMenuSectionInput) => patchJson<MenuSectionResponse>(`/api/menu-sections/${id}`, body),
  },
  products: {
    create: (body: CreateProductInput)             => postJson<CreateProductResponse>('/api/products', body),
    update: (id: string, body: UpdateProductInput) => patchJson<{ ok: true }>(`/api/products/${id}`, body),
    delete: (id: string)                           => deleteJson<{ ok: true }>(`/api/products/${id}`),
  },
  inventory: {
    adjust: (body: StockAdjustmentInput) => postJson<StockAdjustResponse>('/api/inventory/adjustments', body),
  },
  production: {
    plan:       (body: PlanBakeInput)                  => postJson<{ bakeId: string }>('/api/production', body),
    updatePlan: (id: string, body: UpdateBakePlanInput) => patchJson<{ ok: true }>(`/api/production/${id}`, body),
    delete:     (id: string)                           => deleteJson<{ ok: true }>(`/api/production/${id}`),
    record:     (id: string, body: RecordProductionInput) => postJson<{ movementCount: number }>(`/api/production/${id}/record`, body),
  },
  demand: {
    create:      (body: CreateDemandOrderInput)             => postJson<CreateDemandOrderResponse>('/api/demand', body),
    update:      (id: string, body: UpdateDemandOrderInput) => patchJson<{ ok: true }>(`/api/demand/${id}`, body),
    delete:      (id: string)                               => deleteJson<{ ok: true }>(`/api/demand/${id}`),
    pullSubs:    (body: PullSubscriptionsInput)             => postJson<PullSubscriptionsResponse>('/api/demand/subscriptions', body),
    markMissing: (id: string, body: MarkMissingInput)       => postJson<{ marked: number }>(`/api/demand/${id}/missing`, body),
    unmarkMissing: (id: string, body: MarkMissingInput)     => postJson<{ marked: number }>(`/api/demand/${id}/missing/undo`, body),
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
  receipts: {
    create: (body: CreateReceiptInput) => postJson<CreateReceiptResponse>('/api/receipts', body),
    delete: (id: string)               => deleteJson<{ ok: true }>(`/api/receipts/${id}`),
    items: {
      updateRemaining: (receiptId: string, itemId: string, remaining: number) =>
        patchJson<{ ok: true }>(`/api/receipts/${receiptId}/items/${itemId}`, { remaining }),
      delete: (receiptId: string, itemId: string) =>
        deleteJson<{ ok: true }>(`/api/receipts/${receiptId}/items/${itemId}`),
    },
  },
  ingredients: {
    create: (body: CreateIngredientInput)             => postJson<CreateIngredientResponse>('/api/ingredients', body),
    update: (id: string, body: UpdateIngredientInput) => patchJson<{ ok: true }>(`/api/ingredients/${id}`, body),
  },
  customers: {
    create: (body: CreateCustomerInput)             => postJson<CustomerResponse>('/api/customers', body),
    update: (id: string, body: UpdateCustomerInput) => patchJson<CustomerResponse>(`/api/customers/${id}`, body),
    delete: (id: string)                            => deleteJson<{ ok: true }>(`/api/customers/${id}`),
    get:    (id: string)                            => getJson<CustomerResponse>(`/api/customers/${id}`),
    merge:  (id: string, body: MergeCustomersInput) => postJson<{
      targetId: string; ordersMoved: number; subsMoved: number
    }>(`/api/customers/${id}/merge`, body),
  },
  recipes: {
    create: (body: CreateRecipeInput)             => postJson<RecipeResponse>('/api/recipes', body),
    update: (id: string, body: UpdateRecipeInput) => patchJson<RecipeResponse>(`/api/recipes/${id}`, body),
    delete: (id: string)                          => deleteJson<{ ok: true }>(`/api/recipes/${id}`),
  },
  flourCompositions: {
    create: (body: CreateFlourCompositionInput)             => postJson<FlourCompositionResponse>('/api/flour-compositions', body),
    update: (id: string, body: UpdateFlourCompositionInput) => patchJson<FlourCompositionResponse>(`/api/flour-compositions/${id}`, body),
    delete: (id: string)                                    => deleteJson<{ ok: true }>(`/api/flour-compositions/${id}`),
  },
  additionalCosts: {
    create: (body: CreateAdditionalCostInput)             => postJson<AdditionalCostResponse>('/api/additional-costs', body),
    update: (id: string, body: UpdateAdditionalCostInput) => patchJson<AdditionalCostResponse>(`/api/additional-costs/${id}`, body),
    delete: (id: string)                                  => deleteJson<{ ok: true }>(`/api/additional-costs/${id}`),
  },
  customerSubscriptions: {
    create: (body: CreateSubscriptionInput)             => postJson<SubscriptionResponse>('/api/customer-subscriptions', body),
    update: (id: string, body: UpdateSubscriptionInput) => patchJson<SubscriptionResponse>(`/api/customer-subscriptions/${id}`, body),
    delete: (id: string)                                => deleteJson<{ ok: true }>(`/api/customer-subscriptions/${id}`),
  },
  dayCloses: {
    review: (id: string, reviewed: boolean) => patchJson<{ ok: true }>(`/api/day-closes/${id}`, { reviewed }),
    amend:  (id: string, body: AmendDayCloseInput) => patchJson<{ ok: true; dayCloseId: string }>(`/api/day-closes/${id}`, body),
  },
}
