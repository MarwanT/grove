import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, BreadType, CustomerKind } from '@/lib/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

export type CustomerListRow = {
  id: string
  code: number
  name: string
  phone: string | null
  email: string | null
  address: string | null
  kind: CustomerKind
  archived_at: string | null
  merged_into: string | null
  customer_subscriptions: { count: number }[]
}

// Settings → Customers list uses this (deliberately includes archived
// rows so the page can toggle their visibility). Order by code so the
// list is stable as customers rename.
export async function listCustomersWithSubCounts(sb: SB): Promise<CustomerListRow[]> {
  const { data } = await sb
    .from('customers')
    .select('id, code, name, phone, email, address, kind, archived_at, merged_into, customer_subscriptions(count)')
    .order('code')
  return (data ?? []) as unknown as CustomerListRow[]
}

export type CustomerProfile = {
  id: string
  code: number
  name: string
  phone: string | null
  email: string | null
  address: string | null
  notes: string | null
  kind: CustomerKind
  archived_at: string | null
  merged_into: string | null
}

export async function getCustomer(sb: SB, id: string): Promise<CustomerProfile | null> {
  const { data } = await sb
    .from('customers')
    .select('id, code, name, phone, email, address, notes, kind, archived_at, merged_into')
    .eq('id', id)
    .single()
  return data as CustomerProfile | null
}

export type SubscriptionLine = {
  id: string
  customer_id: string
  default_type: BreadType
  default_flour_composition_id: string | null
  default_recipe_id: string | null
  default_product_id: string | null
  default_quantity: number
  active: boolean
  note: string | null
}

export async function listSubscriptionsForCustomer(sb: SB, customerId: string): Promise<SubscriptionLine[]> {
  const { data } = await sb
    .from('customer_subscriptions')
    .select('id, customer_id, default_type, default_flour_composition_id, default_recipe_id, default_product_id, default_quantity, active, note')
    .eq('customer_id', customerId)
    .order('created_at')
  return (data ?? []) as SubscriptionLine[]
}
