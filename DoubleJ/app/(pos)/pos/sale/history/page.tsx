import { redirect } from 'next/navigation'

/** Quick-sale + table history are unified at /pos/history. Redirect old links. */
export default function SaleHistoryRedirect() {
  redirect('/pos/history')
}
