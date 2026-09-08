import { redirect } from 'next/navigation'

/** Quick sale is now a mode of the unified POS landing. Redirect old links. */
export default function QuickSaleRedirect() {
  redirect('/pos')
}
