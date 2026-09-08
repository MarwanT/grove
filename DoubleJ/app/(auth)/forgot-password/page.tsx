'use client'

import { useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import AuthShell, {
  labelClass,
  inputClass,
  buttonClass,
  errorClass,
  noticeClass,
} from '../AuthShell'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')

    // No `redirectTo`: the recovery email template builds its link from the project's
    // Site URL, so each Supabase project (dev / prod) points at its own app on its own.
    const supabase = createClient()
    const { error } = await supabase.auth.resetPasswordForEmail(email)

    setLoading(false)
    // Supabase deliberately does not reveal whether an address has an account, and
    // neither do we — anything but an infrastructure failure reports as sent.
    if (error && error.status !== 400) {
      setError(error.message)
      return
    }
    setSent(true)
  }

  return (
    <AuthShell subtitle="Reset your password">
      {sent ? (
        <div className="space-y-4">
          <p className={noticeClass}>
            If an account exists for <span className="font-medium">{email}</span>, a reset
            link is on its way. It expires in an hour and can only be used once.
          </p>
          <p className="text-center">
            <Link href="/login" className="text-sm text-stone-500 underline">
              Back to sign in
            </Link>
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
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

          {error && <p className={errorClass}>{error}</p>}

          <button type="submit" disabled={loading} className={buttonClass}>
            {loading ? 'Sending…' : 'Send reset link'}
          </button>

          <p className="text-center">
            <Link href="/login" className="text-sm text-stone-500 underline">
              Back to sign in
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  )
}
