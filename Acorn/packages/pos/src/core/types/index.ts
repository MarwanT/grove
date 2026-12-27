// Database types for the module's nine tables — hand-maintained to mirror
// supabase/migrations/20260909000001_acorn_pos_baseline_tables.sql. `tabs` / `tab_items`
// are still read through `as any` casts in places (inherited debt, Acorn/DEBT.md).

// Standard Supabase JSON type — used for jsonb columns so postgrest's insert
// typing resolves (a concrete object type on a jsonb column collapses to never).
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

/** Application role (NOT Postgres's auth.role()). See docs/mallool/rbac-2026-08-10.md. */
export type AppRoleName = 'owner' | 'cashier'
import type { Currency } from '../config'
export type ReceiptCurrency = Currency
export type LedgerDirection = 'in' | 'out'
/** Which path rang a sale: the counter, a table (checkout or split payment), or a host's own path. */
export type SaleChannel = 'quick' | 'tab' | 'external'
export type BusinessDayMode = 'calendar' | 'explicit'

export interface Database {
  public: {
    Tables: {
      /** One row (id = 1): the module's runtime state. Written by the host bootstrap and by
       *  the stamp trigger / close_day (open_business_date); the app never writes it directly. */
      acorn_pos_settings: {
        Row:    { id: 1; time_zone: string; business_day_mode: BusinessDayMode; open_business_date: string | null; lbp_cash_step: number; updated_at: string }
        Insert: { id: 1; time_zone?: string; business_day_mode?: BusinessDayMode; open_business_date?: string | null; lbp_cash_step?: number }
        Update: { time_zone?: string; business_day_mode?: BusinessDayMode; open_business_date?: string | null; lbp_cash_step?: number }
      }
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
          /** Stamped once at insert (the business-day trigger); never re-derived. */
          business_date: string; channel: SaleChannel
          currency: ReceiptCurrency; usd_lbp_rate: number | null
          subtotal_usd: number; discount_usd: number; total_usd: number; tip_usd: number
          tab_id: string | null; superseded_at: string | null
          note: string | null; created_at: string
        }
        Insert: {
          id: string; occurred_at?: string
          business_date?: string; channel?: SaleChannel
          currency: ReceiptCurrency; usd_lbp_rate?: number | null
          subtotal_usd?: number; discount_usd?: number; total_usd: number; tip_usd?: number
          tab_id?: string | null; note?: string | null
        }
        Update: { note?: string | null }
      }
      tabs: {
        Row: {
          id: string; label: string; status: 'open' | 'closed' | 'void'; note: string | null
          sale_id: string | null; opened_at: string; closed_at: string | null
          business_date: string; created_at: string | null
        }
        // business_date is stamped by the trigger when omitted.
        Insert: {
          id?: string; label: string; status?: 'open' | 'closed' | 'void'; note?: string | null
          sale_id?: string | null; opened_at?: string; closed_at?: string | null; business_date?: string
        }
        Update: { label?: string; status?: 'open' | 'closed' | 'void'; note?: string | null; sale_id?: string | null; closed_at?: string | null }
      }
      tab_items: {
        Row: {
          id: string; tab_id: string; product_id: string | null; label: string | null
          qty: number; unit_price_usd: number | null; delivered_qty: number; created_at: string | null
        }
        Insert: {
          id?: string; tab_id: string; product_id?: string | null; label?: string | null
          qty: number; unit_price_usd?: number | null; delivered_qty?: number
        }
        Update: { qty?: number; unit_price_usd?: number | null; label?: string | null; delivered_qty?: number }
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
          id: string; occurred_at: string; business_date: string
          direction: LedgerDirection; category: string; amount_usd: number
          currency: ReceiptCurrency | null; amount_original: number | null
          usd_lbp_rate: number | null; sale_id: string | null
          note: string | null; created_at: string
        }
        // A host writing the ledger directly MUST stamp business_date (docs/contract.md).
        Insert: {
          id?: string; occurred_at?: string; business_date: string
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
          amended_at: string | null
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
