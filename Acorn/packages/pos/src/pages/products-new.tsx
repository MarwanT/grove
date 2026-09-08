import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient, requireOwner } from '../server'
import { listMenuSections } from '../core/menu'
import { ProductForm } from '../react'

export default async function NewProductPage() {
  await requireOwner()
  const menuSections = await listMenuSections(createAdminClient())

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/products" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Products
      </Link>
      <h1 className="text-xl font-semibold mb-4">New product</h1>
      <ProductForm mode="create" menuSections={menuSections.map(s => ({ id: s.id, name: s.name }))} />
    </div>
  )
}
