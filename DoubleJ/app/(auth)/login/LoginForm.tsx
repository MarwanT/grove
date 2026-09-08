'use client'

import { useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { labelClass, inputClass, buttonClass, errorClass } from '../AuthShell'

/** Failures handed back by /auth/confirm as `?error=`, rendered as prose. */
const LINK_ERRORS: Record<string, string> = {
  invalid_link: 'That link was malformed. Request a new one below.',
  expired_link: 'That link has expired or was already used. Request a new one below.',
}

export default function LoginForm() {
  const router = useRouter()
  const linkError = LINK_ERRORS[useSearchParams().get('error') ?? '']

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    const supabase = createClient()
    const { error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      setError(error.message)
      setLoading(false)
      return
    }

    router.push('/overview')
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {linkError && !error && <p className={errorClass}>{linkError}</p>}

      <div>
        <label htmlFor="email" className={labelClass}>
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={e => setEmail(e.target.value)}
          className={inputClass}
        />
      </div>

      <div>
        <label htmlFor="password" className={labelClass}>
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={e => setPassword(e.target.value)}
          className={inputClass}
        />
      </div>

      {error && <p className={errorClass}>{error}</p>}

      <button type="submit" disabled={loading} className={buttonClass}>
        {loading ? 'Signing in…' : 'Sign in'}
      </button>

      <p className="text-center">
        <Link href="/forgot-password" className="text-sm text-stone-500 underline">
          Forgot password?
        </Link>
      </p>
    </form>
  )
}
