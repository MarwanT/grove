// Phase A domain — POS sales + ledger convenience types (derived from Database).
import type { Database } from '../types/index'

export type Sale        = Database['public']['Tables']['sales']['Row']
export type SaleLine    = Database['public']['Tables']['sale_lines']['Row']
export type LedgerEntry = Database['public']['Tables']['ledger_entries']['Row']

/** A closed business day + its drawer reconciliation. See docs/day-close-2026-08-07.md. */
export type DayClose = {
  id:           string
  businessDate: string
  countedUsd:   number
  countedLbp:   number
  expectedUsd:  number
  expectedLbp:  number
  varianceUsd:  number
  varianceLbp:  number
  usdLbpRate:   number | null
  note:         string | null
  closedAt:     string
  /** Set by a re-count; `closedAt` stays the first-close instant (the business-day rule keys on it). */
  amendedAt:    string | null
  reviewedAt:   string | null
  /** Set when a sale underlying this date changed after the close was taken. */
  staleAt:      string | null
}

/** Rolled-up POS figures for a window — drives the stats "Sales (POS)" card. */
export type SaleRevenueSummary = {
  revenue:   number   // Σ sale totals (canonical USD) — mirrors the sale_revenue ledger entries
  cogs:      number   // Σ sale_lines.unit_cost_usd × qty
  margin:    number   // revenue − cogs
  saleCount: number
  itemCount: number   // Σ sale_lines.qty
}
