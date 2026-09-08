/**
 * Shared chrome for the unauthenticated pages (login, forgot-password,
 * reset-password). No interactivity of its own, so it renders inside whichever
 * client component imports it.
 */
export default function AuthShell({
  subtitle,
  children,
}: {
  subtitle: string
  children: React.ReactNode
}) {
  return (
    <div className="min-h-screen flex items-center justify-center px-6 bg-stone-50">
      <div className="w-full max-w-sm">
        <div className="text-center mb-10">
          <div className="text-5xl mb-3">🍞</div>
          <h1 className="text-2xl font-semibold text-stone-800">Mallool</h1>
          <p className="text-stone-500 text-sm mt-1">{subtitle}</p>
        </div>
        {children}
      </div>
    </div>
  )
}

export const labelClass = 'block text-sm font-medium text-stone-700 mb-1'

export const inputClass =
  'w-full rounded-xl border border-stone-200 px-4 py-3 text-base bg-white ' +
  'focus:outline-none focus:ring-2 focus:ring-amber-700'

export const buttonClass =
  'w-full rounded-xl bg-amber-800 text-white py-3 text-base font-medium ' +
  'disabled:opacity-50 active:bg-amber-900'

export const errorClass = 'text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2'

export const noticeClass = 'text-sm text-stone-700 bg-stone-100 rounded-lg px-3 py-2'
