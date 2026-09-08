// Database types — keep in sync with supabase/schema.sql
// Run `supabase gen types typescript --local > app/lib/types.ts` after schema changes.

// Standard Supabase JSON type — used for jsonb columns so postgrest's insert
// typing resolves (a concrete object type on a jsonb column collapses to never).
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

// Free-string label kept only for the legacy `customer_subscriptions.default_type`
// column (subscriptions are deferred, not yet retired). Not used by the product world.
export type BreadType = string
export type BakeStatus = 'planning' | 'in_progress' | 'done' | 'cancelled'
export type OverheadRole = 'overhead' | 'kneader' | 'baker' | 'order_taker'
/** Application role (NOT Postgres's auth.role()). See docs/rbac-2026-08-10.md. */
export type AppRoleName = 'owner' | 'cashier'
export type CustomerKind = 'individual' | 'internal' | 'wholesale' | 'staff'
export type ReceiptCurrency = 'usd' | 'lbp'
export type ReceiptItemKind = 'ingredient' | 'supply'
// Phase A — unified product catalog + finished-goods pool.
export type ProductCostClass = 'produced' | 'assembled' | 'resale'
export type BomComponentKind = 'ingredient' | 'product'
export type MovementReason = 'production' | 'sale' | 'handover' | 'adjustment'
export type LedgerDirection = 'in' | 'out'

export interface Database {
  public: {
    Tables: {
      customers: {
        Row: {
          id: string; code: number; name: string
          phone: string | null; email: string | null; address: string | null
          notes: string | null; kind: CustomerKind
          archived_at: string | null; merged_into: string | null
          created_at: string
        }
        // `code` defaults to nextval('customers_code_seq').
        Insert: {
          id?: string; code?: number; name: string
          phone?: string | null; email?: string | null; address?: string | null
          notes?: string | null; kind?: CustomerKind
          archived_at?: string | null; merged_into?: string | null
        }
        Update: {
          name?: string
          phone?: string | null; email?: string | null; address?: string | null
          notes?: string | null; kind?: CustomerKind
          archived_at?: string | null; merged_into?: string | null
        }
      }
      ingredients: {
        Row: { id: string; name: string; low_stock_threshold_g: number | null }
        Insert: { id?: string; name: string; low_stock_threshold_g?: number | null }
        Update: { name?: string; low_stock_threshold_g?: number | null }
      }
      flour_compositions: {
        Row: { id: string; code: number; name: string; archived_at: string | null }
        // `code` defaults to nextval('flour_compositions_code_seq').
        Insert: { id?: string; code?: number; name: string; archived_at?: string | null }
        Update: { name?: string; archived_at?: string | null }
      }
      flour_composition_parts: {
        Row: { flour_composition_id: string; ingredient_id: string; grams: number }
        Insert: { flour_composition_id: string; ingredient_id: string; grams: number }
        Update: { grams?: number }
      }
      recipes: {
        Row: {
          id: string; code: number; name: string
          default_price: number | null; wholesale_price: number | null
          archived_at: string | null
        }
        // `code` defaults to nextval('recipes_code_seq').
        Insert: {
          id?: string; code?: number; name: string
          default_price?: number | null; wholesale_price?: number | null
          archived_at?: string | null
        }
        Update: {
          name?: string
          default_price?: number | null; wholesale_price?: number | null
          archived_at?: string | null
        }
      }
      recipe_parts: {
        Row: { recipe_id: string; ingredient_id: string; grams: number }
        Insert: { recipe_id: string; ingredient_id: string; grams: number }
        Update: { grams?: number }
      }
      stores: {
        Row: { id: string; code: number; name: string; archived_at: string | null }
        // `code` defaults to nextval('stores_code_seq').
        Insert: { id?: string; code?: number; name: string; archived_at?: string | null }
        Update: { name?: string; archived_at?: string | null }
      }
      menu_sections: {
        Row: { id: string; code: number; name: string; sort_order: number; archived_at: string | null; created_at: string }
        // `code` defaults to nextval('menu_sections_code_seq').
        Insert: { id?: string; code?: number; name: string; sort_order?: number; archived_at?: string | null }
        Update: { name?: string; sort_order?: number; archived_at?: string | null }
      }
      receipts: {
        Row: {
          id: string; receipt_no: number; store_id: string; purchased_at: string
          currency: ReceiptCurrency; usd_lbp_rate: number | null
          note: string | null; created_at: string
        }
        // `receipt_no` defaults to nextval('receipts_no_seq'). Rows are created
        // through the create_receipt RPC, not a direct insert.
        Insert: {
          id?: string; receipt_no?: number; store_id: string; purchased_at: string
          currency?: ReceiptCurrency; usd_lbp_rate?: number | null
          note?: string | null
        }
        Update: { note?: string | null }
      }
      receipt_items: {
        Row: {
          id: string; receipt_id: string; kind: ReceiptItemKind
          ingredient_id: string | null; description: string | null
          brand: string | null; weight_g: number | null; quantity: number; remaining: number
          line_price_lbp: number | null; total_price_usd: number
        }
        // Rows are created through the create_receipt RPC, not a direct insert.
        Insert: {
          id?: string; receipt_id: string; kind?: ReceiptItemKind
          ingredient_id?: string | null; description?: string | null
          brand?: string | null; weight_g?: number | null; quantity?: number; remaining?: number
          line_price_lbp?: number | null; total_price_usd: number
        }
        Update: { remaining?: number }
      }
      additional_costs: {
        Row: {
          id: string; label: string; amount_per_loaf: number
          displayed: boolean; role: OverheadRole
        }
        Insert: {
          id?: string; label: string; amount_per_loaf: number
          displayed?: boolean; role?: OverheadRole
        }
        Update: {
          label?: string; amount_per_loaf?: number
          displayed?: boolean; role?: OverheadRole
        }
      }
      orders: {
        Row: {
          id: string; order_number: number; customer_id: string | null
          taken_by: string | null
          ordered_at: string; note: string | null
          delivery_address: string | null
          delivered_at: string | null; paid: boolean; paid_at: string | null
          cancelled_at: string | null
          needed_by: string | null
          created_at: string
        }
        // `order_number` defaults to nextval('orders_order_number_seq') —
        // omit it from inserts unless you have a specific reason.
        Insert: {
          id?: string; order_number?: number; customer_id?: string | null
          taken_by?: string | null
          ordered_at?: string; note?: string | null
          delivery_address?: string | null
          delivered_at?: string | null; paid?: boolean; paid_at?: string | null
          cancelled_at?: string | null
          needed_by?: string | null
        }
        Update: {
          note?: string | null; customer_id?: string | null
          taken_by?: string | null
          delivery_address?: string | null
          delivered_at?: string | null; paid?: boolean; paid_at?: string | null
          cancelled_at?: string | null
          needed_by?: string | null
        }
      }
      bakes: {
        Row: {
          id: string; bake_number: number; status: BakeStatus
          planned_prep_at: string | null; planned_knead_at: string | null
          planned_bake_at: string; planned_delivery_at: string | null
          note: string | null; created_at: string
        }
        // `bake_number` defaults to nextval('bakes_bake_number_seq').
        Insert: {
          id?: string; bake_number?: number; status?: BakeStatus
          planned_prep_at?: string | null; planned_knead_at?: string | null
          planned_bake_at: string; planned_delivery_at?: string | null
          note?: string | null
        }
        Update: {
          status?: BakeStatus
          planned_prep_at?: string | null; planned_knead_at?: string | null
          planned_bake_at?: string; planned_delivery_at?: string | null
          note?: string | null
        }
      }
      customer_subscriptions: {
        Row: {
          id: string; customer_id: string; default_type: BreadType
          default_flour_composition_id: string | null; default_recipe_id: string | null
          default_product_id: string | null
          default_quantity: number; active: boolean; note: string | null; created_at: string
        }
        Insert: {
          id?: string; customer_id: string; default_type?: BreadType
          default_flour_composition_id?: string | null; default_recipe_id?: string | null
          default_product_id?: string | null
          default_quantity?: number; active?: boolean; note?: string | null
        }
        Update: {
          default_type?: BreadType
          default_flour_composition_id?: string | null; default_recipe_id?: string | null
          default_product_id?: string | null
          default_quantity?: number; active?: boolean; note?: string | null
        }
      }
      // Phase A — unified product catalog. Rows are created via the create_product
      // RPC (header + BOM atomic); direct inserts are typed for completeness.
      products: {
        Row: {
          id: string; code: number; name: string
          cost_class: ProductCostClass
          section_id: string | null; menu_visible: boolean
          retail_price: number | null
          recipe_id: string | null; flour_composition_id: string | null
          buy_price_usd: number | null; labor_cost_usd: number
          archived_at: string | null; created_at: string
        }
        Insert: {
          id?: string; code?: number; name: string
          cost_class: ProductCostClass
          section_id?: string | null; menu_visible?: boolean
          retail_price?: number | null
          recipe_id?: string | null; flour_composition_id?: string | null
          buy_price_usd?: number | null; labor_cost_usd?: number
          archived_at?: string | null
        }
        Update: {
          name?: string
          section_id?: string | null; menu_visible?: boolean
          retail_price?: number | null
          recipe_id?: string | null; flour_composition_id?: string | null
          buy_price_usd?: number | null; labor_cost_usd?: number
          archived_at?: string | null
        }
      }
      product_bom: {
        Row: {
          id: string; product_id: string; component_kind: BomComponentKind
          ingredient_id: string | null; component_product_id: string | null
          grams: number | null; quantity: number | null
        }
        Insert: {
          id?: string; product_id: string; component_kind: BomComponentKind
          ingredient_id?: string | null; component_product_id?: string | null
          grams?: number | null; quantity?: number | null
        }
        Update: { grams?: number | null; quantity?: number | null }
      }
      product_movements: {
        Row: {
          id: string; product_id: string; qty: number; reason: MovementReason
          bake_id: string | null; order_id: string | null
          note: string | null; occurred_at: string; created_at: string
        }
        Insert: {
          id?: string; product_id: string; qty: number; reason: MovementReason
          bake_id?: string | null; order_id?: string | null
          note?: string | null; occurred_at?: string
        }
        Update: { note?: string | null }
      }
      bake_items: {
        Row: {
          id: string; bake_id: string; product_id: string
          planned_qty: number; produced_qty: number
          ingredient_cost_usd: number | null; overhead_cost_usd: number | null
          labor_cost_usd: number | null; unit_cost_usd: number | null
          produced_at: string | null; created_at: string
        }
        Insert: {
          id?: string; bake_id: string; product_id: string
          planned_qty?: number; produced_qty?: number
          ingredient_cost_usd?: number | null; overhead_cost_usd?: number | null
          labor_cost_usd?: number | null; unit_cost_usd?: number | null
          produced_at?: string | null
        }
        Update: {
          planned_qty?: number; produced_qty?: number
          ingredient_cost_usd?: number | null; overhead_cost_usd?: number | null
          labor_cost_usd?: number | null; unit_cost_usd?: number | null
          produced_at?: string | null
        }
      }
      // Phase A · Slice 3 — product demand lines on the orders header. Rows are
      // created via the create_demand_order RPC; direct inserts typed for completeness.
      order_items: {
        Row: {
          id: string; order_id: string; product_id: string
          qty: number; unit_price_usd: number | null; fulfilled_qty: number
          created_at: string
        }
        Insert: {
          id?: string; order_id: string; product_id: string
          qty: number; unit_price_usd?: number | null; fulfilled_qty?: number
        }
        Update: {
          qty?: number; unit_price_usd?: number | null; fulfilled_qty?: number
        }
      }
      // Phase A · Slice 4 — POS sales + ledger. `sales.id` is client-generated
      // (no default) so record_sale is idempotent and the Slice-5 outbox replays
      // cleanly. Rows are written via the record_sale RPC; direct inserts typed
      // for completeness.
      sales: {
        Row: {
          id: string; occurred_at: string
          currency: ReceiptCurrency; usd_lbp_rate: number | null
          subtotal_usd: number; discount_usd: number; total_usd: number; tip_usd: number
          order_id: string | null; note: string | null; created_at: string
        }
        Insert: {
          id: string; occurred_at?: string
          currency: ReceiptCurrency; usd_lbp_rate?: number | null
          subtotal_usd?: number; discount_usd?: number; total_usd: number; tip_usd?: number
          order_id?: string | null; note?: string | null
        }
        Update: { note?: string | null }
      }
      sale_lines: {
        Row: {
          id: string; sale_id: string; product_id: string | null; label: string | null
          qty: number; unit_price_usd: number; unit_cost_usd: number
          created_at: string
        }
        Insert: {
          id?: string; sale_id: string; product_id?: string | null; label?: string | null
          qty: number; unit_price_usd?: number; unit_cost_usd?: number
        }
        Update: { qty?: number; unit_price_usd?: number; unit_cost_usd?: number }
      }
      ledger_entries: {
        Row: {
          id: string; occurred_at: string
          direction: LedgerDirection; category: string; amount_usd: number
          currency: ReceiptCurrency | null; amount_original: number | null
          usd_lbp_rate: number | null; sale_id: string | null
          note: string | null; created_at: string
        }
        Insert: {
          id?: string; occurred_at?: string
          direction: LedgerDirection; category: string; amount_usd: number
          currency?: ReceiptCurrency | null; amount_original?: number | null
          usd_lbp_rate?: number | null; sale_id?: string | null; note?: string | null
        }
        Update: { note?: string | null; category?: string }
      }
      profiles: {
        Row:    { id: string; role: AppRoleName; display_name: string | null; created_at: string }
        Insert: { id: string; role?: AppRoleName; display_name?: string | null }
        Update: { role?: AppRoleName; display_name?: string | null }
      }
      day_closes: {
        Row: {
          id: string; business_date: string
          counted_usd: number; counted_lbp: number
          expected_usd: number; expected_lbp: number
          variance_usd: number; variance_lbp: number
          usd_lbp_rate: number | null; note: string | null
          closed_at: string; closed_by: string | null
          reviewed_at: string | null; reviewed_by: string | null
          stale_at: string | null
        }
        // Written through close_day(); a direct insert is not the supported path.
        Insert: {
          business_date: string
          counted_usd: number; counted_lbp: number
          expected_usd: number; expected_lbp: number
          variance_usd: number; variance_lbp: number
          usd_lbp_rate?: number | null; note?: string | null
          closed_by?: string | null
        }
        Update: { reviewed_at?: string | null; reviewed_by?: string | null; note?: string | null }
      }
    }
    Views: {
      ingredient_prices: {
        Row: { ingredient_id: string; name: string; price_per_gram: number }
      }
      product_stock: {
        Row: { product_id: string; name: string; cost_class: ProductCostClass; on_hand: number }
      }
    }
  }
}
