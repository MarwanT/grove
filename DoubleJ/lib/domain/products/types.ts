// Product catalog convenience types (derived from Database).
import type { Database } from '@/lib/types'

export type Product = Database['public']['Tables']['products']['Row']
