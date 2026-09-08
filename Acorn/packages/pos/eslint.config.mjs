import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * The four layers of @acorn/pos point one way: core → server/api → react → pages.
 *
 *   core   — domain, offline engine, client API, pure flows. No React, no Next, no
 *            server-only. Browser APIs (IndexedDB, Web Locks) are fine.
 *   server — config singleton, supabase factories, authedRoute, guards; and api/**,
 *            the route-handler modules. Never the React layer or pages.
 *   react  — hooks, providers, components. Never server/api (the client boundary),
 *            never next/headers or next/server.
 *   pages  — server components composing the rest. Unconstrained.
 *
 * Encoded twice, belt and suspenders: `no-restricted-imports` over specifiers and
 * `import/no-restricted-paths` over resolved paths (a relative escape hatch is caught
 * too). `src/boundaries.test.ts` reads the COMPUTED config: in flat config two objects
 * setting the same rule id for the same files replace each other rather than merge.
 */
const CORE_BANNED = ["react", "react-dom", "react/*", "react-dom/*", "next", "next/*", "server-only"];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "node_modules/**"]),
  // A package has no `pages/` directory; the rule only makes sense in an app.
  { rules: { "@next/next/no-html-link-for-pages": "off" } },

  {
    files: ["src/core/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: [...CORE_BANNED, "**/server/**", "**/api/**", "**/react/**", "**/pages/**"],
          message: "core is framework-free and imports nothing from server, api, react or pages.",
        }],
      }],
      "import/no-restricted-paths": ["error", {
        zones: [
          { target: "src/core", from: "src/server", message: "core must not import server." },
          { target: "src/core", from: "src/api",    message: "core must not import api." },
          { target: "src/core", from: "src/react",  message: "core must not import react." },
          { target: "src/core", from: "src/pages",  message: "core must not import pages." },
        ],
      }],
    },
  },
  {
    files: ["src/server/**", "src/api/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/react/**", "**/pages/**"],
          message: "server and api must not import the React layer or pages.",
        }],
      }],
      "import/no-restricted-paths": ["error", {
        zones: [
          { target: "src/server", from: "src/react", message: "server must not import react." },
          { target: "src/server", from: "src/pages", message: "server must not import pages." },
          { target: "src/api",    from: "src/react", message: "api must not import react." },
          { target: "src/api",    from: "src/pages", message: "api must not import pages." },
        ],
      }],
    },
  },
  {
    files: ["src/react/**"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/server/**", "**/api/**", "**/pages/**", "next/headers", "next/server", "server-only"],
          message: "react is the client boundary: no server, api, pages, next/headers or next/server.",
        }],
      }],
      "import/no-restricted-paths": ["error", {
        zones: [
          { target: "src/react", from: "src/server", message: "react must not import server." },
          { target: "src/react", from: "src/api",    message: "react must not import api." },
          { target: "src/react", from: "src/pages",  message: "react must not import pages." },
        ],
      }],
    },
  },
]);

export default eslintConfig;
