/**
 * The route manifest: every page and route-handler module the package ships, with the
 * host path it must be mounted at. `acorn-pos mount` writes the host files from it and
 * `acorn-pos mount --check` (and `assertHostMounts`) verify them. Each host file is two
 * lines: a side-effect import of the host's `lib/acorn-pos` (initialises the server
 * config for that route's module graph) and a re-export of the named exports.
 */
export type RouteEntry = {
  /** Path under the host's `app/`, e.g. `(pos)/pos/page.tsx` or `api/tabs/sync/route.ts`. */
  hostPath: string
  /** The package subpath the host file re-exports from, e.g. `pages/pos`. */
  module: string
  /** Named exports to re-export (`['default']`, `['default', 'metadata']`, `['GET', 'POST']`). */
  exports: readonly string[]
}

const page  = (hostPath: string, module: string): RouteEntry => ({ hostPath, module: `pages/${module}`, exports: ['default'] })
const route = (hostPath: string, module: string, ...exports: string[]): RouteEntry => ({ hostPath: `api/${hostPath}/route.ts`, module: `api/${module}`, exports })

export const ROUTE_MANIFEST: readonly RouteEntry[] = [
  page('(pos)/pos/page.tsx',                       'pos'),
  page('(pos)/pos/history/page.tsx',               'pos-history'),
  page('(pos)/pos/tables/[id]/page.tsx',           'tab-detail'),
  page('(pos)/day-close/page.tsx',                 'day-close'),
  page('(pos)/stats/page.tsx',                     'stats'),
  page('(pos)/settings/menu-sections/page.tsx',    'settings-menu-sections'),
  page('(pos)/overview/page.tsx',                  'overview'),
  page('(pos)/products/page.tsx',                  'products'),
  page('(pos)/products/new/page.tsx',              'products-new'),
  page('(pos)/products/[id]/page.tsx',             'products-edit'),

  route('tabs',                            'tabs/index',          'GET', 'POST'),
  route('tabs/sync',                       'tabs/sync',           'POST'),
  route('tabs/[id]',                       'tabs/by-id',          'PATCH'),
  route('tabs/[id]/checkout',              'tabs/checkout',       'POST'),
  route('tabs/[id]/pay',                   'tabs/pay',            'POST'),
  route('tabs/[id]/reopen',                'tabs/reopen',         'POST'),
  route('tabs/[id]/items',                 'tabs/items',          'POST'),
  route('tabs/[id]/items/[itemId]',        'tabs/item-by-id',     'PATCH', 'DELETE'),
  route('tabs/[id]/payments/[saleId]',     'tabs/payment-probe',  'GET'),
  route('sales',                           'sales/index',         'POST'),
  route('sales/[id]/tip',                  'sales/tip',           'PATCH'),
  route('sales/[id]/date',                 'sales/date',          'PATCH'),
  route('day-closes',                      'day-closes/index',    'POST'),
  route('day-closes/[id]',                 'day-closes/by-id',    'PATCH'),
  route('menu-sections',                   'menu-sections/index', 'POST'),
  route('menu-sections/[id]',              'menu-sections/by-id', 'PATCH'),
  route('products',                        'products/index',      'POST'),
  route('products/[id]',                   'products/by-id',      'PATCH', 'DELETE'),
  route('sign-out',                        'sign-out',            'POST'),
]

/** The two lines a host file holds for an entry. */
export function mountFileSource(entry: RouteEntry, configModule = '@/lib/acorn-pos'): string {
  return `import '${configModule}'\nexport { ${entry.exports.join(', ')} } from '@acorn/pos/${entry.module}'\n`
}
