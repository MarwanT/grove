import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { getProduct } from '@/lib/domain/products/service'
import type { ProductWithBom } from '@/lib/domain/products/types'
import { loadCostContext, productUnitCostBreakdown } from '@/lib/domain/products/cost'
import ProductForm from '../ProductForm'
import { loadProductRefData } from '../refData'
import ProductCostCard from '@/components/ProductCostCard'
import { requireOwner } from '@/lib/auth/guard'

type Ctx = { params: Promise<{ id: string }> }

export default async function EditProductPage({ params }: Ctx) {
  await requireOwner()
  const { id } = await params
  const supabase = createAdminClient()

  const [product, ref, costCtx] = await Promise.all([
    getProduct(supabase, id) as Promise<ProductWithBom | null>,
    loadProductRefData(id),
    loadCostContext(supabase),
  ])
  if (!product) notFound()

  const breakdown = productUnitCostBreakdown(id, costCtx)
  // Names for assembled BOM lines (ingredients + sub-products).
  const nameById = new Map<string, string>([
    ...ref.ingredients.map(i => [i.id, i.name] as const),
    ...ref.products.map(p => [p.id, p.name] as const),
  ])

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/products" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Menu &amp; catalog
      </Link>
      <h1 className="text-xl font-semibold mb-4">{product.name}</h1>
      <ProductCostCard breakdown={breakdown} retailPrice={product.retail_price} nameById={nameById} />
      <ProductForm
        mode="edit"
        product={product}
        recipes={ref.recipes}
        flourCompositions={ref.flourCompositions}
        menuSections={ref.menuSections}
        ingredients={ref.ingredients}
        products={ref.products}
      />
    </div>
  )
}
