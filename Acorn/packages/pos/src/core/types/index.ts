// Database types for the POS tables. Hand-maintained until the module ships generated
// types for its own baseline (Stage 1); `tabs` / `tab_items` are still read through
// `as any` casts (inherited debt).

// Standard Supabase JSON type — used for jsonb columns so postgrest's insert
// typing resolves (a concrete object type on a jsonb column collapses to never).
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

/** Application role (NOT Postgres's auth.role()). See docs/mallool/rbac-2026-08-10.md. */
export type AppRoleName = 'owner' | 'cashier'
import type { Currency } from '../config'
export type ReceiptCurrency = Currency
/** Kept only until the POS page stops reading `products.cost_class` (Stage 1, ports commit). */
export type ProductCostClass = 'produced' | 'assembled' | 'resale'
export type LedgerDirection = 'in' | 'out'

export interface Database {
  public: {
    Tables: {
      menu_sections: {
        Row: { id: string; code: number; name: string; sort_order: number; archived_at: string | null; created_at: string }
        // `code` defaults to nextval('menu_sections_code_seq').
        Insert: { id?: string; code?: number; name: string; sort_order?: number; archived_at?: string | null }
        Update: { name?: string; sort_order?: number; archived_at?: string | null }
      }
      products: {
        Row: {
          id: string; code: number; name: string
          section_id: string | null; menu_visible: boolean
          retail_price: number | null; unit_cost_usd: number | null
          archived_at: string | null; created_at: string
        }
        Insert: {
          id?: string; code?: number; name: string
          section_id?: string | null; menu_visible?: boolean
          retail_price?: number | null; unit_cost_usd?: number | null
          archived_at?: string | null
        }
        Update: {
          name?: string
          section_id?: string | null; menu_visible?: boolean
          retail_price?: number | null; unit_cost_usd?: number | null
          archived_at?: string | null
        }
      }
      // `sales.id` is client-generated (no default) so record_sale is idempotent and the
      // offline outbox replays cleanly. Rows are written via the record_sale RPC; direct
      // inserts typed for completeness.
      sales: {
        Row: {
          id: string; occurred_at: string
          currency: ReceiptCurrency; usd_lbp_rate: number | null
          subtotal_usd: number; discount_usd: number; total_usd: number; tip_usd: number
          note: string | null; created_at: string
        }
        Insert: {
          id: string; occurred_at?: string
          currency: ReceiptCurrency; usd_lbp_rate?: number | null
          subtotal_usd?: number; discount_usd?: number; total_usd: number; tip_usd?: number
          note?: string | null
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
    Views: Record<string, never>
  }
}
