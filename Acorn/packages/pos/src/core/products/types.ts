// Product catalog convenience types (derived from Database).
import type { Database } from '../types/index'

export type Product = Database['public']['Tables']['products']['Row']
