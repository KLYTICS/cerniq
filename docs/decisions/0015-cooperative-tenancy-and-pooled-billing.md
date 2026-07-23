# ADR-0015 — Cooperative tenancy + pooled billing

**Status**: proposed (encodes the pure economics; enum + Stripe wiring gated on operator)
**Date**: 2026-07-23
**Deciders**: operator (Erwin Kiess-Alfonso)
**Supersedes**: none — opens OPERATOR_DECISIONS.md OD-025, OD-026, OD-027

## Context

CERNIQ's Phase-1 commercial surface (ADR-0014) is single-tenant SaaS: one
principal, one subscription, one meter. A recurring adoption target does not
fit that shape — a **cooperative**: a group of independent member
organisations that want to share one CERNIQ deployment and one commercial
relationship while keeping their agents, policies, and audit trails isolated
from each other.

Cooperatives are a natural fit for CERNIQ for reasons that are structural, not
marketing:

1. **Non-custodial by construction.** CERNIQ stores only public keys
   (invariant 1). No member has to trust a central party — including the co-op
   administrator — with private key material. A cooperative that would never
   hand its secrets to a single vendor can still share one CERNIQ.
2. **Isolation is already per-`principalId`** (invariant 5), enforced to
   Prisma, Redis, queues, and webhooks. A member is just a principal; the
   isolation a co-op needs already exists and is tested.
3. **The audit chain is publicly verifiable** (`/.well-known/audit-signing-key`,
   ADR-0005). A cooperative needs member-auditable, no-single-party-trust
   governance — which is what an append-only signed chain that any member can
   verify offline already provides.

What does _not_ exist is the **commercial model**. Buying single-tenant seats
individually wastes the cooperative's aggregate headroom: a member who crosses
their own tier quota pays overage even while a neighbouring member's quota sits
idle. That is precisely the inefficiency a cooperative exists to remove.

## Decision

Adopt a **pooled-meter cooperative model**, encoded as pure economics in
`apps/api/src/modules/billing/coop.ts` (paired spec `coop.spec.ts`):

1. **Tenancy.** A cooperative is one CERNIQ deployment shared by N member
   principals. Isolation stays per-`principalId`; nothing about the verify hot
   path, denial precedence, or multi-tenant boundary changes.

2. **Seats.** Each member is a _seat_ on a metered base tier — DEVELOPER or
   GROWTH (`COOP_BASE_TIERS`). FREE (a lifetime trial, ADR-0014) and ENTERPRISE
   (custom-invoiced) cannot seed a pooled meter and are rejected by
   `assertCoopBaseTier`.

3. **Pooled quota.** The co-op's monthly verify allowance is the base tier's
   per-seat quota × seat count (`pooledQuota`). Metered overage is billed only
   when _aggregate_ usage exceeds the _pool_ (`poolOverage`), never per-member
   while pooled quota remains. Overage is priced at the unchanged ADR-0014 rate
   ($0.0008/verify).

4. **Cost apportionment.** `coopQuote` returns the whole monthly bill (seats +
   optional per-member admin dues + pooled overage) and apportions it back to
   members: flat components split evenly per seat, usage-driven overage split in
   proportion to each member's consumption (`splitOverage`, largest-remainder,
   conservation-exact). Proportional-to-total is the default; a
   fair-share-excess variant (only members above the per-capita line pay
   overage) is documented as a policy knob and intentionally **not** the
   default.

5. **The honest pitch number.** `coopSavingsVsIndividual` compares the same
   members buying the tier individually vs. pooling. Because the base
   subscription is identical either way, every dollar of savings is overage the
   pool absorbed — so the result is always `savedCents ≥ 0`. Pooling is a Pareto
   improvement. We can pitch it without a caveat.

### What is intentionally NOT in this ADR (operator gates)

- **OD-025 — a `COOP`/`FEDERATION` `PlanTier` enum value + Stripe wiring.** A
  first-class co-op tier requires a Prisma migration (append-only after
  deploy — CLAUDE.md) and a Stripe product/price. Until the operator approves
  it, a cooperative is _modelled_ as N metered seats whose pooled economics
  `coop.ts` computes for quotes, dashboards, and pitches. No schema change
  ships in this ADR.
- **OD-026 — admin-dues default.** Whether the co-op charges members a monthly
  admin due (and how much) is the co-op's own governance choice; `coopQuote`
  takes it as an input defaulting to 0.
- **OD-027 — governance / threshold-signing for the shared audit chain.**
  Whether a cooperative deployment should require M-of-N member signatures on
  the audit signing key (vs. the single operator key today) is a security
  decision deferred to the first co-op deployment. Documented in
  `docs/COOP_ADOPTION.md` § Governance.

## Consequences

### Positive

- **A cooperative can be quoted today** with real numbers from `coop.ts`, with
  zero schema risk and zero hot-path change.
- **Pooling savings are provably non-negative**, so the co-op pitch is honest
  (no "results may vary" asterisk on the headline).
- **Reuses existing isolation + audit invariants** rather than inventing a new
  tenancy layer — smallest blast radius.
- **Keeps the single-tenant funnel intact.** `plans.ts` is untouched; `coop.ts`
  layers on top of it.

### Negative

- **A modelled co-op still bills as N individual Stripe subscriptions** until
  OD-025 lands, so pooled overage relief is a _reconciliation/credit_ the co-op
  admin applies, not an automatic Stripe line item. This is a real operational
  seam and is called out in `docs/COOP_ADOPTION.md` § Billing.
- **`coopQuote` throws on non-metered tiers.** Callers must catch or pre-check
  with `isCoopBaseTier`. Deliberate: a silent $0 quote for FREE would be worse.
- **No enforcement of the pool at the verify hot path.** Pooling is a billing
  construct; a member can still exceed their own seat's rate limit. If a co-op
  wants a shared _rate_ limit (not just a shared _quota_), that is future work
  gated with OD-025.

### Neutral

- `docs/spec/06_COOPERATIVE_GTM.md` and `docs/COOP_ADOPTION.md` are authored
  alongside this ADR; they must move together if the model changes.
- The pooled-quota math assumes uniform seat tiers. Mixed-tier co-ops (some
  DEVELOPER, some GROWTH members) are out of scope for v1 — a co-op picks one
  base tier for all seats.

## Alternatives considered

### Alt A — First-class `COOP` PlanTier now

Add the enum value, Stripe product, and dashboard tier in this change. Rejected
for now: it forces a Prisma migration and a Stripe console change (operator-
owned, CLAUDE.md "operator decisions still pending" #6) before we have a single
co-op asking for it. The pure model lets us validate demand and quote real
numbers first; OD-025 promotes it to a real tier when a co-op signs.

### Alt B — Flat per-member pricing, no pooling

Each member pays a fixed monthly fee, no shared meter. Simpler to bill, but it
throws away the cooperative's entire economic reason to exist (aggregate
efficiency) and is strictly worse for members with uneven usage. Rejected.

### Alt C — Fair-share-excess overage split as the default

Only members above the pool's per-capita line pay overage. Philosophically
"fairer" for usage discipline, but it penalises a member for a legitimate spike
even when the pool as a whole is under budget, and it is harder to explain.
Kept as a documented policy knob, not the default. Rejected as default.

### Alt D — Co-op runs its own fork / self-hosts with no CERNIQ commercial tie

A cooperative could self-host the OSS surface and never enter a commercial
relationship. This is legitimate and `docs/COOP_ADOPTION.md` documents the
self-host path. It is not an _alternative to_ the pooled model — it is the
floor the pooled model must beat on convenience (managed deployment, support,
SLA). Complementary, not competing.

## How to reverse this decision

1. **Code** — delete `apps/api/src/modules/billing/coop.ts` +
   `coop.spec.ts`. Nothing else imports them yet (pure, additive), so removal
   is clean.
2. **If OD-025 had landed** — a `COOP` enum value cannot be deleted (migrations
   are append-only); it would be deprecated in place and its Stripe price
   archived.
3. **Docs** — retract `docs/spec/06_COOPERATIVE_GTM.md` and the co-op sections
   of `docs/COOP_ADOPTION.md`; close OD-025/026/027 as "won't do".

## References

- ADR-0014 (pricing tiers + free trial) — the base tiers this pools on
- ADR-0005 (audit-chain canonicalization) — the shared-ledger property
- ADR-0002 (non-custodial key policy) — why co-ops can trust a shared instance
- `apps/api/src/modules/billing/coop.ts` (the encoded economics)
- `apps/api/src/modules/billing/plans.ts` (the tiers pooled on)
- `docs/COOP_ADOPTION.md` (self-host + tenancy + governance playbook)
- `docs/spec/06_COOPERATIVE_GTM.md` (co-op go-to-market doctrine)
- `OPERATOR_DECISIONS.md` OD-025 / OD-026 / OD-027
- root `CLAUDE.md` invariants 1 (non-custodial), 5 (per-principal isolation)
