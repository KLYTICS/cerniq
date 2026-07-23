# Scaffold — SCALE plan tier (Round 18) + COOP tier (OD-025)

> **What this is**: a complete, ready-to-apply scaffold for landing the `SCALE`
> `PlanTier` enum server-side (the deferred "Round 18 schema migration"
> referenced across `plans.ts` and the dashboard), plus notes on the `COOP`
> tier. It is delivered as a scaffold — **not applied** — because it is a Prisma
> enum migration best run locally against a database, and it touches the
> currently-green billing + dashboard + parity gates. Apply it in one pass;
> every diff below is exact.
>
> **Why not already applied**: adding a `PlanTier` value requires a DB migration
>
> - `prisma generate` + coordinated dashboard mapper removal + parity update.
>   The operator is picking up the API/SDK locally; this hands them a paste-ready
>   change that keeps all gates green.
>
> **Source of truth**: ADR-0014 (SCALE = $1,499 / 5M verifies / $0.0008 overage).
> `COOP` pricing is **OPERATOR-INPUT-NEEDED** (OD-025) — do not invent it.

---

## Part A — SCALE tier (fully specified by ADR-0014)

### A1. Prisma schema — `apps/api/prisma/schema.prisma`

```diff
 enum PlanTier {
   FREE
   DEVELOPER
   GROWTH
+  SCALE
   ENTERPRISE
 }
```

> Postgres enum values are ordered; `SCALE` is placed before `ENTERPRISE` to
> read as an ascending ladder. `ALTER TYPE ... ADD VALUE` cannot set position on
> older PG, so the migration below appends — order in `schema.prisma` is
> cosmetic and does not need to match the physical enum order.

### A2. Migration — new dir `apps/api/prisma/migrations/<timestamp>_add_scale_plan_tier/migration.sql`

```sql
-- Round 18: add SCALE to PlanTier (ADR-0014). Additive, non-destructive.
-- NOTE: ADD VALUE cannot run inside a transaction on PostgreSQL < 12; Prisma
-- handles this. No backfill needed — no existing rows use SCALE.
ALTER TYPE "PlanTier" ADD VALUE 'SCALE';
```

Generate + apply locally:

```sh
pnpm --filter @cerniq/api prisma:generate
pnpm --filter @cerniq/api prisma migrate deploy   # or: prisma migrate dev --name add_scale_plan_tier
```

### A3. Plan definition — `apps/api/src/modules/billing/plans.ts`

Add a `SCALE` entry to the `PLANS` object (mirror `GROWTH`; ADR-0014 values are
price/quota/overage — the rest are recommended, tune to taste):

```ts
  SCALE: {
    tier: 'SCALE',
    displayName: 'Scale',
    monthlyPriceCents: 149_900,          // ADR-0014: $1,499
    monthlyVerifyQuota: 5_000_000,       // ADR-0014: 5M/mo
    overagePerCallE4: 8,                 // ADR-0014: $0.0008/verify
    agentCap: 1_000,                     // recommended (GROWTH=100)
    auditRetentionDays: 365,             // recommended
    bateAccess: true,
    webhooks: true,
    stripeEnvSuffix: 'SCALE',            // reads STRIPE_PRICE_ID_SCALE
    verifyP99TargetMs: 100,              // recommended (GROWTH=120)
    verifyRateLimit: { limit: 5_000, ttlMs: 1_000 }, // recommended (~2.5k rps)
  },
```

Also delete the "PENDING enum migration" caveat comments in the file header now
that SCALE is real.

### A4. Plan tests — `apps/api/src/modules/billing/plans.spec.ts`

```diff
-    expect(Object.keys(PLANS).sort()).toEqual(['DEVELOPER', 'ENTERPRISE', 'FREE', 'GROWTH']);
+    expect(Object.keys(PLANS).sort()).toEqual(['DEVELOPER', 'ENTERPRISE', 'FREE', 'GROWTH', 'SCALE']);
```

Add coverage: `getPlan('SCALE')` returns the definition; overage metered like
DEVELOPER/GROWTH; rate limit is finite.

### A5. Dashboard — remove the `SCALE → GROWTH` fallback

`apps/dashboard/app/billing/_components/AutoCheckout.tsx` (around L37–L40):

```diff
-  // SCALE doesn't exist server-side yet — fall back to GROWTH ...
-  if (t === 'TEAM' || t === 'SCALE') return 'GROWTH';
+  if (t === 'TEAM') return 'GROWTH';   // TEAM is GROWTH's display name
+  if (t === 'SCALE') return 'SCALE';   // SCALE now exists server-side (Round 18)
```

`apps/dashboard/lib/pricing-source.ts` (L157–L160): remove the hardcoded SCALE
display synthesis — SCALE now comes from the server plan/`pricing.json`:

```diff
-    displayName: id === 'TEAM' ? 'Team' : id === 'SCALE' ? 'Scale' : t.display_name,
-    price: id === 'SCALE' ? '$1,499 / mo' : formatPrice(t.monthly_price_cents),
-    verifies: id === 'SCALE' ? '5M / mo' : formatVerifies(t.monthly_verify_quota, ...),
+    displayName: id === 'TEAM' ? 'Team' : t.display_name,
+    price: formatPrice(t.monthly_price_cents),
+    verifies: formatVerifies(t.monthly_verify_quota, t.lifetime_verify_quota),
```

### A6. Discovery — `/.well-known/pricing.json`

SCALE will now appear automatically if the endpoint derives from `PLANS`
(it does). Confirm the response includes SCALE and update any snapshot.

### A7. Parity — `tests/cross-package/dashboard-pricing-parity.spec.ts`

This test asserts the dashboard's pricing tiers agree with the server. Once SCALE
is server-backed, update the expected tier set to include SCALE and drop any
"SCALE is display-only" carve-out. Re-run `pnpm test:parity`.

### A8. Stripe (operator)

Populate `STRIPE_PRICE_ID_SCALE` in the deploy env (LAUNCH §4.2 already lists it).

### A9. Verify (all must stay green)

```sh
pnpm --filter @cerniq/api prisma:generate
pnpm --filter @cerniq/api typecheck
pnpm --filter @cerniq/api test -- --testPathPattern billing
pnpm --filter @cerniq/dashboard typecheck
pnpm check:openapi-prisma        # PlanTier is not a mapped OpenAPI enum today — should stay ✓
pnpm test:parity                 # includes dashboard-pricing-parity
pnpm check:migrations            # new migration is additive/immutable
```

---

## Part B — COOP tier (OD-025 — operator-pricing-gated)

**Do not fabricate COOP pricing.** The cooperative model already works today
without a `COOP` enum value: `apps/api/src/modules/billing/coop.ts` (ADR-0015)
models a cooperative as N metered seats (DEVELOPER/GROWTH) and computes pooled
quota + savings. A first-class `COOP` `PlanTier` is only needed for **automatic
pooled Stripe invoicing**, which is OD-025.

When the operator decides OD-025 (COOP monthly/seat price + Stripe pooled price):

1. Add `COOP` to the `PlanTier` enum + migration (same shape as A1/A2).
2. Add a `COOP` `PlanDefinition` to `PLANS`. Its `monthlyPriceCents`,
   `monthlyVerifyQuota`, and overage are the **OD-025 decision** — leave a
   `// OPERATOR-INPUT-NEEDED (OD-025)` marker until then.
3. Wire `coop.ts`'s `coopQuote` to emit a Stripe pooled line instead of the
   reconciliation-credit note documented in `docs/COOP_ADOPTION.md` §4.
4. Move OD-025 from OPEN → DECIDED and update ADR-0015 "Consequences → Negative".

Everything else (isolation, audit, per-member policy) is already shipped — COOP
is purely a **billing-productization** step.

---

## What NOT to do

- Don't apply Part A without a database — `ADD VALUE` needs a live migration.
- Don't add COOP with a placeholder price — that fabricates an operator decision.
- Don't remove the dashboard mappers before the enum migration lands, or the
  pricing page will reference a server tier that doesn't exist.

---

_CERNIQ · SCALE/COOP tier scaffold · 2026-07-23 · ADR-0014, ADR-0015, OD-025_
