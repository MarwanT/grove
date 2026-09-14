import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

// Env-routing guard: NEXT_PUBLIC_* is baked at build time, so a stale .env.local (which
// overrides .env.development AND .env.production) could silently point `next dev` at the
// PRODUCTION database — or bake the dev URL into a production build. Fail hard instead.
// Production is the hosted project; development is the local Supabase CLI stack (there is
// no hosted dev project — Free tier, two projects per account, both production).
const PROD_REF = "xvnhjjaxvhcvuhmdeaqd"; // Supabase project "DoubleJ"
const LOCAL_HOSTS = ["127.0.0.1", "localhost"]; // the CLI stack (`supabase start`)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (process.env.NODE_ENV === "development" && supabaseUrl.includes(PROD_REF)) {
  throw new Error(
    "NEXT_PUBLIC_SUPABASE_URL points at the PRODUCTION Supabase project in development.\n" +
    "Remove NEXT_PUBLIC_SUPABASE_* from .env.local — dev values belong in .env.development.",
  );
}
if (process.env.NODE_ENV === "production" && LOCAL_HOSTS.some(h => supabaseUrl.includes(h))) {
  throw new Error(
    "NEXT_PUBLIC_SUPABASE_URL points at the LOCAL Supabase stack in a production build.\n" +
    "Remove NEXT_PUBLIC_SUPABASE_* from .env.local — prod values belong in .env.production.",
  );
}

const nextConfig: NextConfig = {
  // @acorn/pos is TypeScript source in the workspace; Next compiles it through this.
  transpilePackages: ["@acorn/pos"],
  // The workspace root (Grove/) holds the only lockfile; Next and OpenNext both infer
  // the monorepo from it, and the symlinked package must be traced into the bundle.
  outputFileTracingRoot: fileURLToPath(new URL("..", import.meta.url)),
};

export default nextConfig;

// Enables the Cloudflare bindings/context (getCloudflareContext) during `next dev`.
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
initOpenNextCloudflareForDev();
