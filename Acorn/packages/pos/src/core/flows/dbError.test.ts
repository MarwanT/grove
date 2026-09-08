import { describe, it, expect } from 'vitest'
import { nextDbError, type DbError } from './dbError'

/**
 * The boot-banner rule, whose previous inline form — `setDbError(bootError ?? clear)` —
 * broke the source contract in both directions at once: the set branch clobbered a
 * standing write-sourced message, and the clear branch treated a merely SKIPPED reconcile
 * as a server success, wiping "Signed out" on an offline boot while every edit queued
 * unsent.
 */
describe('nextDbError', () => {
  const write: DbError = { message: "Couldn't open that tab — storage refused the write.", source: 'write' }
  const signedOut: DbError = { message: 'Signed out — sign in to sync tables.', source: 'server' }
  const read: DbError = { message: 'Another Mallool window is open. Close it, then reload this one.', source: 'read' }

  it('a standing write message is never touched by boot, whatever the outcome', () => {
    expect(nextDbError(write, 'auth', 3)).toBe(write)
    expect(nextDbError(write, 'server', 3)).toBe(write)
    expect(nextDbError(write, 'applied', 3)).toBe(write)
    expect(nextDbError(write, 'silent', 0)).toBe(write)
  })

  it('auth and server outcomes set their message', () => {
    expect(nextDbError(null, 'auth', 3)).toMatchObject({ source: 'server', message: expect.stringContaining('Signed out') })
    expect(nextDbError(read, 'server', 3)).toMatchObject({ source: 'server' })
  })

  it('a real server success retracts read- and server-sourced messages', () => {
    expect(nextDbError(signedOut, 'applied', 3)).toBeNull()
    expect(nextDbError(read, 'applied', 3)).toBeNull()
    expect(nextDbError(null, 'applied', 3)).toBeNull()
  })

  it('a SKIPPED reconcile is not a server success — Signed out stands, read clears', () => {
    expect(nextDbError(signedOut, 'silent', 3)).toBe(signedOut)
    expect(nextDbError(read, 'silent', 3)).toBeNull()
    expect(nextDbError(null, 'silent', 3)).toBeNull()
  })

  it('silent on a device with NO tabs speaks — an empty board hiding live tables invites duplicates', () => {
    expect(nextDbError(null, 'silent', 0)).toMatchObject({ source: 'server', message: expect.stringContaining('no saved tables') })
  })
})
