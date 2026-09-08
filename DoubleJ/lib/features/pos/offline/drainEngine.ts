// Shared drain-engine lifecycle for the offline queues (sales outbox, tab sync).
// One parameterized engine owns the machinery both queues used to duplicate:
// single-flight guard, backoff timer, `online` listener, safety poll, and
// init/stop wiring. Each queue supplies only its drain pass.

/** Exponential backoff (capped 30s) + up to 30% jitter. */
export function computeBackoff(attempt: number): number {
  const base = Math.min(1000 * 2 ** attempt, 30000)
  return base + Math.random() * 0.3 * base
}

export type DrainEngine = {
  /** Run one drain pass (single-flight — a concurrent call returns immediately). */
  drain: () => Promise<void>
  /** Wire triggers once (online event + safety poll) and kick a boot drain. Idempotent. */
  init: () => void
  /** Tear down timers/listeners and reset state (e.g. on provider unmount). */
  stop: () => void
}

export function createDrainEngine(opts: {
  /** One drain pass. `scheduleRetry(attempt)` arms the backoff timer for a retryable failure. */
  runPass: (api: { scheduleRetry: (attempt: number) => void }) => Promise<void>
  /** Safety-poll interval for flaky `online` events; the pass bails cheaply when idle. */
  pollMs?: number
  /** One-time housekeeping on the first init (e.g. prune old synced rows). */
  onFirstInit?: () => void
}): DrainEngine {
  const pollMs = opts.pollMs ?? 15000
  let draining = false
  let wired = false
  let backoffTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let onlineHandler: (() => void) | null = null

  function scheduleRetry(attempt: number) {
    // A pass that was already in flight when stop() ran must not re-arm the backoff:
    // the timer it sets would keep retrying on a torn-down engine (no listeners, no
    // provider, no remaining way to cancel) until the page unloads.
    if (!wired) return
    if (backoffTimer) clearTimeout(backoffTimer)
    backoffTimer = setTimeout(() => { backoffTimer = null; void drain() }, computeBackoff(attempt))
  }

  async function drain(): Promise<void> {
    if (draining) return
    draining = true
    try {
      await opts.runPass({ scheduleRetry })
    } finally {
      draining = false
    }
  }

  function init() {
    if (!wired) {
      wired = true
      onlineHandler = () => void drain()
      window.addEventListener('online', onlineHandler)
      pollTimer = setInterval(() => void drain(), pollMs)
      opts.onFirstInit?.()
    }
    void drain()
  }

  function stop() {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
    if (backoffTimer) { clearTimeout(backoffTimer); backoffTimer = null }
    if (onlineHandler) { window.removeEventListener('online', onlineHandler); onlineHandler = null }
    draining = false
    wired = false
  }

  return { drain, init, stop }
}
