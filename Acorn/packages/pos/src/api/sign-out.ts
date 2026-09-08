import { NextResponse } from 'next/server'
import { createServerSupabaseClient, getAcornPos } from '../server'

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient()
  await supabase.auth.signOut()
  return NextResponse.redirect(new URL(getAcornPos().paths.login, request.url), { status: 303 })
}
