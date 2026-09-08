import 'server-only'
import { redirect } from 'next/navigation'
import type { User } from '@supabase/supabase-js'
import { isTransientAuthError } from '../core/auth/transientAuth'
import { getAcornPos } from './config'
import { createServerSupabaseClient } from './supabase'

/**
 * The guard half of a host's app shell. Mirrors the middleware: "Supabase unreachable"
 * keeps the session and renders (the service worker serves real offline navigations;
 * this covers the degradation case), a real signed-out session goes to the login page.
 * Without it an offline SSR render bounced to /login even though the middleware let
 * it through.
 */
export async function requireSession(): Promise<{ user: User | null; offline: boolean }> {
  const supabase = await createServerSupabaseClient()
  let user: User | null = null
  let offline = false
  try {
    const { data, error } = await supabase.auth.getUser()
    user = data.user
    if (!user && error) offline = isTransientAuthError(error)
  } catch {
    offline = true
  }
  if (!user && !offline) redirect(getAcornPos().paths.login)
  return { user, offline }
}
