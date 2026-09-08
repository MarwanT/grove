import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient, requireOwner } from '../server'
import { getProduct } from '../core/products'
import { listMenuSections } from '../core/menu'
import { ProductForm, type ProductFormProduct } from '../react'

type Ctx = { params: Promise<{ id: string }> }

export default async function EditProductPage({ params }: Ctx) {
  await requireOwner()
  const { id } = await params
  const supabase = createAdminClient()
  const [product, menuSections] = await Promise.all([
    getProduct(supabase, id) as Promise<ProductFormProduct | null>,
    listMenuSections(supabase),
  ])
  if (!product) notFound()

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/products" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Products
      </Link>
      <h1 className="text-xl font-semibold mb-4">{product.name}</h1>
      <ProductForm mode="edit" product={product} menuSections={menuSections.map(s => ({ id: s.id, name: s.name }))} />
    </div>
  )
}
