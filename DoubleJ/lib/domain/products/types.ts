// Phase A domain — product catalog convenience types (derived from Database).
import type { Database } from '@/lib/types'

export type Product        = Database['public']['Tables']['products']['Row']
export type ProductBomRow  = Database['public']['Tables']['product_bom']['Row']
export type ProductStock   = Database['public']['Views']['product_stock']['Row']

/** A product with its BOM lines embedded (for the edit page). */
export type ProductWithBom = Product & { product_bom: ProductBomRow[] }
