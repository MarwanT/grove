import { describe, it, expect } from 'vitest'
import { idleBatch, startWrite, settleWrite } from './writeBatch'

/**
 * Replay a sequence of taps, applying ONLY what the reducer returns — the harness must not
 * decide anything itself, or it tests itself instead of the rule (the first draft of this
 * file set the banner on every 'fail' and so passed against the very bug it was written for).
 */
function bannerAfter(steps: ('start' | 'ok' | 'fail')[]): boolean {
  let batch = idleBatch
  let banner = false
  for (const s of steps) {
    if (s === 'start') { batch = startWrite(batch); continue }
    const r = settleWrite(batch, s === 'ok')
    batch = r.batch
    if (r.action === 'show') banner = true
    else if (r.action === 'clear') banner = false
  }
  return banner
}

describe('writeBatch', () => {
  it('a failure speaks even with a newer write already in flight', () => {
    // Round 12: keyed to the newest write, this failure was swallowed and nothing was shown.
    expect(bannerAfter(['start', 'start', 'fail'])).toBe(true)
  })

  it('a later success does not retract an earlier write\'s failure', () => {
    // Round 11, the same pair in the other order: the slower success cleared the banner.
    expect(bannerAfter(['start', 'start', 'fail', 'ok'])).toBe(true)
  })

  it('an earlier success does not retract while a sibling write is still in flight', () => {
    expect(bannerAfter(['start', 'start', 'ok', 'fail'])).toBe(true)
  })

  it('the next good tap after the batch settles clears it', () => {
    expect(bannerAfter(['start', 'fail', 'start', 'ok'])).toBe(false)
  })

  it('a clean batch never raises it', () => {
    expect(bannerAfter(['start', 'start', 'ok', 'ok'])).toBe(false)
  })

  it('settling more than started cannot drive pending negative', () => {
    expect(settleWrite(idleBatch, true).batch.pending).toBe(0)
  })
})
