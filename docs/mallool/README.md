# Mallool POS docs — read-only snapshot

Copied verbatim from `/Users/marwantutunji/Workspace/Client/Mallool` at commit `02f8a6d`
(tag `v0.2.0`, `development` = `main`, 2026-09-06), on 2026-09-08. The live copies in Mallool
win on conflict; nothing here is edited.

| File | Feeds |
|---|---|
| `architecture-modularity-2026-07-15.md` | The two-spine ADR and its revisit trigger, which DoubleJ has now fired |
| `pos-tabs-invariants-2026-09-01.md` | The module's `docs/invariants.md` (Stage 1) — the POS contract |
| `tab-delivery-2026-08-25.md` | Per-unit delivery rules; the manifest `id` rule; the SW `?dev=1` flag |
| `day-close-2026-08-07.md` | The per-currency drawer reconciliation rule |
| `rbac-2026-08-10.md` | Server-as-the-only-data-path; the service-role traps; revoke names PUBLIC |
| `auth-and-roles-2026-08-06.md` | Token-hash password reset; the Supabase dashboard checklist a new host repeats |
| `order-reservations-2026-07-21.md` | Soft reservations — Mallool-only, kept for the stock port's `reserved` |
| `assessment-2026-07-14.md` | The operating-pivot plan: three product classes, offline-first, build-not-buy |
| `mallool-app-README.md` | Ops: the three runtimes, env layout, release and backup procedure |

**Two status headers are stale.** `tab-delivery-2026-08-25.md` and `rbac-2026-08-10.md`
say "dev only — not merged, not on prod". Both are merged: `feature/tab-delivery` landed on
`development` and shipped as `v0.2.0`; RBAC shipped as `v0.1.0`/`v0.1.1` on 2026-08-24.

`day-close-2026-08-07.md` §"Resolved" item 1 is superseded in place by migration
`20260903100000_amend_sale_date_stale_posture` (warn-don't-block); the doc says so itself.
