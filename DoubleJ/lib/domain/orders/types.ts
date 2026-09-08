import type { Database } from '@/lib/types'
import type { ProductCostClass } from '@/lib/types'

// A demand order reuses the `orders` header (customer, delivery, delivered/cancelled).
export type DemandOrder = Database['public']['Tables']['orders']['Row']
export type OrderItem   = Database['public']['Tables']['order_items']['Row']

export type OrderItemProduct = {
  name: string
  cost_class: ProductCostClass
  retail_price: number | null
}
export type OrderItemWithProduct = OrderItem & { product: OrderItemProduct | null }

export type DemandOrderWithItems = DemandOrder & {
  customer: { id: string; name: string; address: string | null } | null
  order_items: OrderItemWithProduct[]
}

/** Σ open (qty − fulfilled_qty) per product, across non-delivered / non-cancelled orders. */
export type DemandByProduct = Map<string, number>
