import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Minimal config: the app is fully dynamic (live Supabase reads), so no R2
// incremental cache is wired up. Caching can be layered in later.
export default defineCloudflareConfig({});
