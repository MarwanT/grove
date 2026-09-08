import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, GitMerge, Archive } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { formatUSD, formatDate } from '@/lib/utils'
import { getCustomer, listSubscriptionsForCustomer } from '@/lib/queries/customers'
import { listCustomers } from '@/lib/queries/reference'
import KindChip from '@/components/KindChip'
import SubscriptionLines from './SubscriptionLines'
import EditCustomerForm from './EditCustomerForm'
import MergeButton from './MergeButton'
import RemoveButton from './RemoveButton'
import { requireOwner } from '@/lib/auth/guard'

export type { CustomerProfile as Customer, SubscriptionLine } from '@/lib/queries/customers'
export type { RefRow } from '@/lib/queries/reference'

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner()
  const { id } = await params
  const supabase = createAdminClient()

  const [customer, lines, ordersRes, orderCountRes, allActive, productsRes] = await Promise.all([
    getCustomer(supabase, id),
    listSubscriptionsForCustomer(supabase, id),
    // Past DEMAND orders for this customer (order_items = new world; the inner join
    // keeps this disjoint from any legacy per-loaf orders).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('orders')
      .select('id, order_number, ordered_at, order_items!inner(qty, unit_price_usd, product:products(name))')
      .eq('customer_id', id).order('ordered_at', { ascending: false }).limit(20),
    // ALL orders (incl. any surviving legacy rows) — the server delete-guard counts
    // these, so canDelete must too, or the button offers Delete then 409s.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('orders').select('id', { count: 'exact', head: true }).eq('customer_id', id),
    listCustomers(supabase),   // active-only, feeds the merge target picker
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('products').select('id, name').is('archived_at', null).order('name'),
  ])
  const products = (productsRes.data ?? []) as { id: string; name: string }[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pastOrders = (ordersRes.data ?? []) as any[]
  const totalOrderCount = (orderCountRes.count ?? 0) as number

  if (!customer) notFound()

  // If this customer was itself merged away, look up the target so the
  // banner can name it. Cheap one-row fetch when applicable.
  const mergedInto = customer.merged_into
    ? await getCustomer(supabase, customer.merged_into)
    : null
  const mergeCandidates = allActive.filter(c => c.id !== customer.id)
  // Archived for any other reason (not via merge): show an Archived
  // banner + Unarchive button instead of the merged-into one.
  const archivedSolo = customer.archived_at != null && customer.merged_into == null
  // Hard delete is safe iff the customer has zero orders AND zero
  // active+inactive subscriptions. Server re-validates regardless.
  const canDelete = !customer.archived_at && totalOrderCount === 0 && lines.length === 0

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/settings/customers" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Customers
      </Link>
      <div className="flex items-start gap-2">
        <span className="text-stone-400 text-sm font-mono mt-1">#{customer.code}</span>
        <h1 className="text-xl font-semibold">{customer.name}</h1>
        {customer.kind !== 'individual' && <span className="mt-1.5"><KindChip kind={customer.kind} /></span>}
      </div>
      {customer.phone   && <p className="text-stone-500 text-sm">{customer.phone}</p>}
      {customer.email   && <p className="text-stone-500 text-sm">{customer.email}</p>}
      {customer.address && <p className="text-stone-500 text-sm mt-1 whitespace-pre-wrap">{customer.address}</p>}
      {customer.notes   && <p className="text-stone-500 text-sm mt-1 whitespace-pre-wrap">{customer.notes}</p>}

      {mergedInto && (
        <div className="mt-4 bg-stone-50 border border-stone-200 rounded-2xl p-3 text-sm">
          <p className="text-stone-600 inline-flex items-center gap-1.5">
            <GitMerge size={14} className="text-stone-500" />
            Merged into{' '}
            <Link
              href={`/settings/customers/${mergedInto.id}`}
              className="text-amber-800 font-medium hover:underline"
            >
              #{mergedInto.code} {mergedInto.name}
            </Link>
          </p>
          <p className="text-stone-400 text-xs mt-1">
            All orders + subscriptions live on the target now. The edit form and subscription
            management are suppressed on this archived record.
          </p>
        </div>
      )}

      {archivedSolo && (
        <div className="mt-4 bg-stone-50 border border-stone-200 rounded-2xl p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <p className="text-stone-600 inline-flex items-center gap-1.5">
              <Archive size={14} className="text-stone-500" />
              Archived
            </p>
            <RemoveButton id={customer.id} mode="unarchive" />
          </div>
          <p className="text-stone-400 text-xs mt-1">
            Hidden from new-order pickers. Orders + subscriptions stay on this record.
          </p>
        </div>
      )}

      {!mergedInto && !archivedSolo && (
        <>
          <div className="mt-3 flex items-center gap-4">
            <EditCustomerForm
              id={customer.id}
              initialName={customer.name}
              initialPhone={customer.phone}
              initialEmail={customer.email}
              initialAddress={customer.address}
              initialNotes={customer.notes}
              initialKind={customer.kind}
            />
            <MergeButton
              source={{
                id:      customer.id,
                code:    customer.code,
                name:    customer.name,
                phone:   customer.phone,
                email:   customer.email,
                address: customer.address,
                notes:   customer.notes,
                kind:    customer.kind,
              }}
              candidates={mergeCandidates}
            />
            <RemoveButton id={customer.id} mode={canDelete ? 'delete' : 'archive'} />
          </div>

          <div className="mt-6">
            <h2 className="text-sm font-semibold text-stone-700 mb-1">Weekly subscriptions</h2>
        <p className="text-stone-500 text-xs mb-3">
          Each line is a <strong>product</strong> + weekly quantity that pulls into demand orders.
          Pause a line when the customer is away.
        </p>
        <SubscriptionLines
          customerId={customer.id}
          lines={lines}
          products={products}
        />
      </div>

      <div className="mt-8">
        <h2 className="text-sm font-semibold text-stone-700 mb-1">Past orders</h2>
        <p className="text-stone-500 text-xs mb-3">
          Most recent first, up to 20.
        </p>
        {pastOrders.length === 0 ? (
          <p className="text-stone-400 text-sm text-center py-6">No past orders.</p>
        ) : (
          <ul className="space-y-2">
            {pastOrders.map(o => {
              const items = o.order_items ?? []
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const itemCount = items.reduce((s: number, i: any) => s + Number(i.qty), 0)
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const total = items.reduce((s: number, i: any) => s + Number(i.qty) * Number(i.unit_price_usd ?? 0), 0)
              return (
                <li key={o.id}>
                  <Link
                    href={`/demand/${o.id}`}
                    className="flex items-center gap-3 bg-white rounded-xl border border-stone-100 shadow-sm px-3 py-2.5 active:bg-stone-50"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-stone-800">
                        Order #{o.order_number} <span className="text-stone-400 text-xs">· {itemCount} item{itemCount === 1 ? '' : 's'}</span>
                      </p>
                      <p className="text-stone-400 text-xs">{formatDate(o.ordered_at)}</p>
                    </div>
                    <span className="text-sm font-semibold text-stone-800">{formatUSD(total)}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>
        </>
      )}
    </div>
  )
}
