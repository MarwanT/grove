import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Architectural boundary rules (docs/architecture-modularity-2026-07-15.md).
 *
 * The package-by-domain layout has two spines under `lib/domain/*` (inventory,
 * ledger, products, money, …) and feature modules under `lib/features/*` (pos,
 * production, finance). The ADR encodes two rules as lint errors:
 *   1. the domain spine points INWARD only — it may not import feature modules
 *      or UI (app / components);
 *   2. a feature may not import a sibling feature — features depend on the
 *      domain spine, never on each other.
 *
 * We encode them two ways, belt-and-suspenders:
 *   - core `no-restricted-imports` over the `@/` path alias (zero-dep, transparent);
 *   - `import/no-restricted-paths` (from eslint-plugin-import, already a Next dep),
 *     which resolves each import to a file path and so ALSO catches a boundary
 *     crossed via a relative path (`../../production/x`), not just the alias.
 * Intra-module relative imports inside one element stay free (they resolve within
 * the same zone). `FEATURES` is forward-looking — only `pos` exists under
 * lib/features today, so the feature-sibling rule guards nothing yet by design.
 *
 * NOTE: "only the domain writes the finished-goods pool" is a stronger claim
 * than import graphs can express (it's about which file calls
 * `.from('product_movements')`). It's upheld structurally: `product_movements`
 * is written solely through `lib/domain/inventory/movements.ts`, and rule 1
 * keeps that writer inside the spine.
 */
const FEATURES = ["pos", "production", "finance"];

/**
 * Shared infrastructure must not reach into a feature. `lib/api/client.ts` type-imported a
 * POS store type for the shape of a server response, inverting the inward-only rule — and
 * nothing caught it, because the cross-feature rules below only target lib/features/<f>/**.
 *
 * DO NOT add `lib/domain/**` here. Rule 1 below already covers it, and in flat config two
 * config objects that set the SAME rule id for the SAME files do not merge — the later one
 * REPLACES the earlier. This block once listed lib/domain/** and thereby deleted Rule 1's
 * "domain must not import UI" ban outright: `--print-config` showed the app/components
 * patterns and zones gone, and a domain file importing a React component linted clean.
 * `lib/**` minus the two ruled areas covers every shared module — lib/api, lib/queries,
 * lib/services, lib/validators, lib/hooks, lib/auth and the loose lib/*.ts — because the
 * first version of this block enumerated directories by hand and left five of them outside
 * every boundary rule. Per-object `ignores` keeps lib/domain (Rule 1) and lib/features
 * (Rule 2) out, so no two config objects set these rule ids for the same files.
 */
const sharedInfraOverride = {
  files: ["lib/**"],
  ignores: ["lib/domain/**", "lib/features/**"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [{
          group: ["@/lib/features/*", "@/lib/features/**"],
          message:
            "Inward-only: shared lib modules may not import lib/features/*. " +
            "Move the shared type or helper into lib/domain/*.",
        }],
      },
    ],
    "import/no-restricted-paths": [
      "error",
      {
        // One zone, scoped by the files/ignores globs above: lib/domain has Rule 1 and
        // lib/features has Rule 2 and both are ignored here, so "lib" resolves to exactly
        // the shared modules this block owns.
        zones: [
          { target: "lib", from: "lib/features", message: "Inward-only: shared infrastructure may not import lib/features." },
        ],
      },
    ],
  },
}

const crossFeatureOverride = (self) => ({
  files: [`lib/features/${self}/**`],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: FEATURES.filter((f) => f !== self).flatMap((other) => [
          {
            group: [`@/lib/features/${other}`, `@/lib/features/${other}/**`],
            message:
              `Cross-feature import: lib/features/${self} may not import lib/features/${other}. ` +
              "Features depend inward on lib/domain/*, never on each other.",
          },
        ]),
      },
    ],
    // Same rule, resolved by path so a relative cross-feature import is caught too.
    "import/no-restricted-paths": [
      "error",
      {
        zones: FEATURES.filter((f) => f !== self).map((other) => ({
          target: `lib/features/${self}`,
          from: `lib/features/${other}`,
          message: `Cross-feature import: lib/features/${self} may not import lib/features/${other}.`,
        })),
      },
    ],
  },
});

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Cloudflare/OpenNext build output + generated types:
    ".open-next/**",
    ".wrangler/**",
    "cloudflare-env.d.ts",
  ]),

  // Rule 1 — the domain spine points inward only.
  // Sole owner of these rule ids for lib/domain/**: no later config object may name that glob
  // for `no-restricted-imports` / `import/no-restricted-paths` without silently replacing this.
  {
    files: ["lib/domain/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/features/*", "@/lib/features/**"],
              message:
                "Domain spine must not import feature modules — dependencies point inward. " +
                "Move shared logic into lib/domain/*.",
            },
            {
              group: ["@/app/*", "@/app/**", "@/components/*", "@/components/**"],
              message:
                "Domain spine must not import UI (app / components) — keep the spine framework-agnostic.",
            },
          ],
        },
      ],
      // Same inward-only rule, resolved by path so a relative escape hatch
      // (`../../features/x`, `../../../components/x`) is caught as well.
      "import/no-restricted-paths": [
        "error",
        {
          zones: [
            {
              target: "lib/domain",
              from: "lib/features",
              message: "Domain spine must not import feature modules — dependencies point inward.",
            },
            {
              target: "lib/domain",
              from: "app",
              message: "Domain spine must not import UI (app) — keep the spine framework-agnostic.",
            },
            {
              target: "lib/domain",
              from: "components",
              message: "Domain spine must not import UI (components) — keep the spine framework-agnostic.",
            },
          ],
        },
      ],
    },
  },

  // Rule 2 — a feature may not import a sibling feature.
  sharedInfraOverride,
  ...FEATURES.map(crossFeatureOverride),
]);

export default eslintConfig;
