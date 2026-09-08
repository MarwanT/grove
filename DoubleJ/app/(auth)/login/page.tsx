import { Suspense } from 'react'
import AuthShell from '../AuthShell'
import LoginForm from './LoginForm'

// The form is split out as a client component so its `useSearchParams` (which reads
// the `?error=` handed back by /auth/confirm) sits under a Suspense boundary —
// without one, Next refuses to prerender this page.
export default function LoginPage() {
  return (
    <AuthShell subtitle="Sourdough order tracker">
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  )
}
