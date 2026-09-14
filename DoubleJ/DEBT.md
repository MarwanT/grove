# Debt

One line per item, plus why. Not fixed inline — we decide together what moves into a pass.
- `next.config.ts`'s project-ref guard is inert (`PROD_REF` / `DEV_REF` are empty) until Stage 2 fills them, so "the build fails on the wrong project" is not true yet — alongside the `TODO_*_REF` script placeholders (review round 1).
- Smoke test 2026-09-14 on the local stack covered: sign-in both roles, tab open / items / served counts / checkout with tip, LBP quick sale at a rate, history grouping, cashier day close with a per-currency variance and note, owner review, reopen → stale → re-count. NOT covered: the offline queue in a real browser (the browser extension disconnected before the step) — it runs on the owner's device during the soak (plan 2.9b), airplane mode on, one quick sale, back online.
