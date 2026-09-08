// @vitest-environment node
import 'fake-indexeddb/auto'   // api.tabs.update asks the attempt gate, which reads the local store
import { describe, it, expect, vi, afterEach } from 'vitest'
import { api } from './api'

/**
 * ApiResult.status carries one meaning: present = the server answered, absent = the request
 * never got there. Only getJson honoured it, so every POST/PATCH/DELETE reported a genuine
 * 401 exactly like being offline — a contract the type's own doc comment already promised
 * and the reconcile's signed-out banner already depends on for the GET half.
 */
describe('ApiResult.status', () => {
  afterEach(() => vi.unstubAllGlobals())

  const respond = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    })))

  it('is set on a POST that the server refused', async () => {
    respond(401, { error: 'Unauthorized' })
    const res = await api.tabs.open({ label: 'T1' })
    expect(res).toMatchObject({ ok: false, status: 401 })
  })

  it('is set on a PATCH the server rejected as invalid', async () => {
    respond(400, { error: 'Nothing to update.' })
    const res = await api.tabs.update('t1', {})
    expect(res).toMatchObject({ ok: false, status: 400 })
  })

  it('is set even when the error body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>502</html>', { status: 502 })))
    const res = await api.tabs.open({ label: 'T1' })
    expect(res).toMatchObject({ ok: false, status: 502 })
  })

  it('is ABSENT when the request never reached the server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    const res = await api.tabs.open({ label: 'T1' })
    expect(res.ok).toBe(false)
    expect(res).not.toHaveProperty('status')
  })
})
