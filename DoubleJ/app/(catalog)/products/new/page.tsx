import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import ProductForm from '../ProductForm'
import { loadProductRefData } from '../refData'
import { requireOwner } from '@/lib/auth/guard'

export default async function NewProductPage() {
  await requireOwner()
  const { recipes, flourCompositions, menuSections, ingredients, products } = await loadProductRefData()

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/products" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Menu &amp; catalog
      </Link>
      <h1 className="text-xl font-semibold mb-4">New product</h1>
      <ProductForm
        mode="create"
        recipes={recipes}
        flourCompositions={flourCompositions}
        menuSections={menuSections}
        ingredients={ingredients}
        products={products}
      />
    </div>
  )
}
