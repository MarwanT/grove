import { redirect } from 'next/navigation'

/** The tables board is now the unified POS landing at /pos. Redirect old links. */
export default function TablesRedirect() {
  redirect('/pos')
}
