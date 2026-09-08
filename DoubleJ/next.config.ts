import type { NextConfig } from "next";

// Env-routing guard: NEXT_PUBLIC_* is baked at build time, so a stale .env.local (which
// overrides .env.development AND .env.production) could silently point `next dev` at the
// PRODUCTION database — or bake the dev URL into a production build. Fail hard instead.
const PROD_REF = "edtgarvbdjxdpielnnhz"; // Supabase project "Mallool"
const DEV_REF = "mptyxtsropymeduogefl";  // Supabase project "Mallool Dev"
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (process.env.NODE_ENV === "development" && supabaseUrl.includes(PROD_REF)) {
  throw new Error(
    "NEXT_PUBLIC_SUPABASE_URL points at the PRODUCTION Supabase project in development.\n" +
    "Remove NEXT_PUBLIC_SUPABASE_* from .env.local — dev values belong in .env.development.",
  );
}
if (process.env.NODE_ENV === "production" && supabaseUrl.includes(DEV_REF)) {
  throw new Error(
    "NEXT_PUBLIC_SUPABASE_URL points at the DEV Supabase project in a production build.\n" +
    "Remove NEXT_PUBLIC_SUPABASE_* from .env.local — prod values belong in .env.production.",
  );
}

const nextConfig: NextConfig = {
  /* config options here */
};

export default nextConfig;

// Enables the Cloudflare bindings/context (getCloudflareContext) during `next dev`.
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
initOpenNextCloudflareForDev();
