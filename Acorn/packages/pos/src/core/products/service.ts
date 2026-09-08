import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/index'
import type { CreateProductInput, UpdateProductInput } from './schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** Typed error → route maps to an HTTP status by `instanceof` (see authedRoute). */
export class ProductServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'ProductServiceError'
    this.status = status
  }
}

export type CreateProductResult = { productId: string }

/** Create a product (auto-coded by sequence). */
export async function createProduct(sb: SB, input: CreateProductInput): Promise<CreateProductResult> {
  const { data, error } = await sb
    .from('products')
    .insert({
      name:          input.name,
      section_id:    input.sectionId ?? null,
      menu_visible:  input.menuVisible ?? true,
      retail_price:  input.retailPrice ?? null,
      unit_cost_usd: input.unitCostUsd ?? null,
    })
    .select('id')
    .single()
  if (error) {
    if (error.code === '23505') throw new ProductServiceError('A product with that name already exists.', 409)
    throw new ProductServiceError(error.message, 500)
  }
  return { productId: (data as { id: string }).id }
}

/** Partial update of the scalar fields. */
export async function updateProduct(sb: SB, id: string, input: UpdateProductInput): Promise<void> {
  const patch: Record<string, unknown> = {}
  if (input.name        !== undefined) patch.name          = input.name
  if (input.sectionId   !== undefined) patch.section_id    = input.sectionId
  if (input.menuVisible !== undefined) patch.menu_visible  = input.menuVisible
  if (input.retailPrice !== undefined) patch.retail_price  = input.retailPrice
  if (input.unitCostUsd !== undefined) patch.unit_cost_usd = input.unitCostUsd
  if (input.archived_at !== undefined) patch.archived_at   = input.archived_at
  if (Object.keys(patch).length === 0) return

  const { error } = await sb.from('products').update(patch).eq('id', id)
  if (error) {
    if (error.code === '23505') throw new ProductServiceError('A product with that name already exists.', 409)
    throw new ProductServiceError(error.message, 500)
  }
}

/** Delete a product; blocked (409) when a sale or an open tab still references it. */
export async function deleteProduct(sb: SB, id: string): Promise<void> {
  const { error } = await sb.from('products').delete().eq('id', id)
  if (error) {
    // sale_lines / tab_items reference products ON DELETE RESTRICT; a foreign-key
    // violation means it is in use — archive, don't 500. (A device's offline queue can
    // still hold a sale for it: the server cannot see device queues; the 409 verdict on
    // drain and the needs-attention strip own that aftermath.)
    if (error.code === '23503') {
      throw new ProductServiceError('Product is used by a sale or a tab — archive it instead.', 409)
    }
    throw new ProductServiceError(error.message, 500)
  }
}

const PRODUCT_COLS = 'id, code, name, section_id, menu_visible, retail_price, unit_cost_usd, archived_at'

/** All products (catalog management view), ordered by code. Embeds the section name. */
export async function listProducts(sb: SB) {
  const { data, error } = await sb
    .from('products')
    .select(`${PRODUCT_COLS}, section:menu_sections(name)`)
    .order('code')
  if (error) throw error
  return data
}

/** A single product (edit page). */
export async function getProduct(sb: SB, id: string) {
  const { data, error } = await sb
    .from('products')
    .select(PRODUCT_COLS)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}
