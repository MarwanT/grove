import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Locks the role gates on API routes in place.
 *
 * The code review found these missing everywhere: pages were guarded but routes were
 * not, and since RBAC step 4 moved routes onto a service-role client, RLS no longer
 * backstops them — the gate in code is the *only* thing standing between a cashier and
 * the cost model. A missing `role: 'owner'` is silent: the route simply works for
 * everyone. This test makes it loud.
 *
 * Deliberately asserts both directions. Locking only the owner list would let someone
 * "fix" a 403 on the POS by gating /api/sales to owner, which would break the offline
 * outbox replay for the person the app exists for.
 */

const API = join(process.cwd(), 'app', 'api')

/** Cost model, catalog, config, and money amendments that move a closed boundary. */
const OWNER_ONLY = [
  'additional-costs', 'customer-subscriptions',
  'flour-compositions', 'ingredients', 'menu-sections',
  'products', 'receipts', 'recipes', 'stores',
  'customers/[id]',            // read/mutate/merge one customer
  'sales/[id]/date',           // moves a sale across a reconciliation boundary
]

/**
 * Routes whose rule is too conditional for a `role:` option, so it lives in the handler.
 * A static grep can't evaluate the logic — but it can insist the logic is still there,
 * which is what catches someone deleting it while "simplifying".
 */
const IN_HANDLER_GATED: Record<string, string[]> = {
  // Sign-off is owner-only; a re-count is owner-any-day / cashier-today-only.
  'day-closes/[id]': [
    "actor !== 'owner'",
    'todayInBeirut()',
    'Only an owner can review',
    'Only an owner can re-count a previous day',
  ],
}

/**
 * The operational surface a cashier needs on shift. `/api/sales` and `/api/tabs/sync`
 * especially: they are what the offline outbox replays.
 */
const MUST_STAY_OPEN = [
  'sales/route.ts', 'sales/[id]/tip', 'tabs', 'demand',
  'production', 'inventory/adjustments',
  'day-closes/route.ts',       // the cashier submits the count
  'customers/route.ts',        // taking an order needs a customer
]

function routeFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) routeFiles(full, acc)
    else if (entry === 'route.ts') acc.push(full)
  }
  return acc
}

const files = routeFiles(API).map(f => ({
  rel:  f.slice(API.length + 1),
  body: readFileSync(f, 'utf8'),
}))

/** `authedRoute(` occurrences, minus those in comments. */
const handlerCount = (body: string) =>
  body.split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//'))
      .join('\n').split('authedRoute(').length - 1

const ownerGateCount = (body: string) =>
  body.split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//'))
      .join('\n').split("role: 'owner'").length - 1

describe('API route role gates', () => {
  it('finds route files at all (guards against a silently empty sweep)', () => {
    expect(files.length).toBeGreaterThan(30)
  })

  for (const prefix of OWNER_ONLY) {
    it(`gates every handler under ${prefix} to owner`, () => {
      const matched = files.filter(f => f.rel.startsWith(prefix))
      expect(matched.length, `no route files under ${prefix}`).toBeGreaterThan(0)
      for (const f of matched) {
        const handlers = handlerCount(f.body)
        if (handlers === 0) continue
        expect(ownerGateCount(f.body), `${f.rel} has ${handlers} handler(s) but fewer owner gates`)
          .toBeGreaterThanOrEqual(handlers)
      }
    })
  }

  for (const [prefix, markers] of Object.entries(IN_HANDLER_GATED)) {
    it(`keeps the in-handler role logic in ${prefix}`, () => {
      const matched = files.filter(f => f.rel.startsWith(prefix))
      expect(matched.length, `no route files under ${prefix}`).toBeGreaterThan(0)
      for (const f of matched) {
        for (const marker of markers) {
          expect(f.body, `${f.rel} lost its in-handler gate: ${marker}`).toContain(marker)
        }
      }
    })
  }

  for (const prefix of MUST_STAY_OPEN) {
    it(`keeps ${prefix} reachable by a cashier`, () => {
      const matched = files.filter(f => f.rel.startsWith(prefix))
      expect(matched.length, `no route files under ${prefix}`).toBeGreaterThan(0)
      for (const f of matched) {
        expect(ownerGateCount(f.body), `${f.rel} is owner-gated but a cashier needs it`).toBe(0)
      }
    })
  }
})
