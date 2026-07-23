# CERNIQ — Cooperative adoption playbook

> **Audience**: an administrator standing up CERNIQ for a cooperative — a group
> of independent member organisations sharing one deployment and one commercial
> relationship, with each member's agents, policies, and audit trail isolated
> from the others.
>
> **Companion docs**: ADR-0015 (tenancy + pooled billing decision),
> `docs/spec/06_COOPERATIVE_GTM.md` (how to pitch it), `LAUNCH.md` (surface
> deploy sequence), `docs/RELEASE_WAVE_01.md` (go-live wave).
>
> **Status honesty rule** (per `docs/CLAUDE.md`): everything below is labelled
> shipped / gated / planned. Nothing here is aspirational.

---

## 1. Why a cooperative fits CERNIQ

Three properties of the platform are structural, not marketing — they are the
reason a co-op can adopt CERNIQ without the usual "trust the vendor" tax.

| Property                    | What it means for a co-op                                                                                                                                                             | Where it lives                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| **Non-custodial**           | CERNIQ stores only public keys. No member hands private key material to the co-op admin or to CERNIQ. A co-op that would never centralise its secrets can still share one deployment. | invariant 1 (`CLAUDE.md`), ADR-0002        |
| **Per-member isolation**    | Each member is a `principal`. Isolation by `principalId` is enforced to Prisma, Redis, queues, and webhooks — a member cannot see another member's agents, policies, or events.       | invariant 5, `apps/api` guards             |
| **Member-auditable ledger** | The audit chain is append-only and signed; any member verifies it offline via the public JWKS. Governance needs no single trusted party.                                              | ADR-0005, `/.well-known/audit-signing-key` |

---

## 2. Topology choices

Pick one. All three keep per-member isolation; they differ in who runs the
control plane and where trust sits.

### Topology A — Managed shared instance (recommended first step)

One CERNIQ API + dashboard, run by the co-op admin (or by CERNIQ as a managed
service). Members are principals on it. Fastest to stand up; the co-op admin
operates the plane.

```
        ┌─────────────── CERNIQ (one deployment) ───────────────┐
member A │  principalId = A   agents, policies, audit (isolated) │
member B │  principalId = B   agents, policies, audit (isolated) │
member C │  principalId = C   agents, policies, audit (isolated) │
        └────────────────────────────────────────────────────────┘
                     shared, publicly-verifiable audit chain
```

### Topology B — Shared control plane, member-run verify edge

The co-op runs the API; each member runs the **relying-party verifier**
(`packages/verifier-rp`) at their own edge. Verification is offline against the
published JWKS, so a member keeps honouring agent tokens even if the shared API
is briefly unreachable. No member depends on the central API being up to make a
verify decision.

- Shipped surface: `@cerniq/verifier-rp` (Ed25519 offline verify, JWKS SWR
  cache, replay LRU, revocation cache; edge-runtime ready — no `node:crypto`).

### Topology C — Federated (each member self-hosts, shared trust roots)

Each member runs its own CERNIQ, and members cross-verify each other's agents by
trusting each other's published JWKS. This is the most decentralised shape and
maps cleanly onto the project's own canonical-repo model (Radicle-seeded,
mirrored to GitHub). **Status: planned** — cross-instance JWKS trust lists are
not yet a first-class config surface. Track under OD-025 follow-ups. Do not
promise C as available today.

---

## 3. Stand up a shared instance (Topology A)

### 3.1 Local / pilot (minutes)

```sh
# Postgres 16 + Redis 7 for local dev
docker compose -f infra/dev/docker-compose.dev.yml --env-file infra/dev/.env up -d --build

# Seed a demo principal + agent + policy so the dashboard has something to show
pnpm tsx scripts/seed-dev.ts
```

Point the SDK/examples at it with `CERNIQ_API_BASE` (defaults to
`http://localhost:4000`). Walk a member through `examples/node-quickstart`
(register principal → agent → policy → sign → verify) to hit the aha moment.

### 3.2 Production (managed)

Follow `LAUNCH.md` §4 (API → Railway) and §6 (dashboard → Vercel). The co-op
needs, at minimum:

- `api.<coop-domain>` and `app.<coop-domain>` DNS (LAUNCH.md G-DOMAIN).
- An IdP for the dashboard — Auth0 default, Clerk/WorkOS swappable via the
  `IdpAdapter` binding (OD-015). Members log in as users under the co-op's
  IdP org.
- KMS for the audit signing key. Env-var keys are the accepted v1 default
  (OD-014 / G-KMS); AWS/GCP/Vault adapters are shipped for post-launch.

### 3.3 Onboard each member

For every member org, the co-op admin:

1. Creates the member's **principal** (its isolation boundary).
2. Issues the member a **management API key** (`X-CERNIQ-API-Key`) and, for its
   relying parties, a **verify-only key** (`X-CERNIQ-Verify-Key`).
3. The member registers its own agents (Ed25519 keypairs generated locally —
   private keys never leave the member) and authors its policies.
4. Onboarding progress is tracked server-side (`PrincipalOnboarding`,
   `GET /v1/me/onboarding`) so both the dashboard checklist and `cerniq doctor`
   can show a member exactly what's left.

---

## 4. Billing a cooperative

The economics are encoded as pure functions in
`apps/api/src/modules/billing/coop.ts` (ADR-0015). The model:

- Each member is a **seat** on a metered base tier (DEVELOPER or GROWTH).
- The co-op's monthly verify allowance is **pooled**: per-seat quota × seats.
- Overage is billed only when _aggregate_ usage exceeds the _pool_, at the
  unchanged $0.0008/verify (ADR-0014). A member's idle quota absorbs another
  member's spike.
- Optional per-member **admin dues** cover the co-op's own ops overhead.

Get a quote in code:

```ts
import { coopQuote, coopSavingsVsIndividual } from 'apps/api/src/modules/billing/coop';

const members = [80_000, 10_000, 20_000]; // this month's verifies per member
coopQuote({ tier: 'DEVELOPER', memberVerifies: members });
// → { pooledQuota: 150_000, overageVerifies: 0, totalMonthlyCents: 14_700, ... }

coopSavingsVsIndividual({ tier: 'DEVELOPER', memberVerifies: members });
// → { savedCents: 2_400, overageAvoidedVerifies: 30_000, ... }  ($24 saved this month)
```

**The pooling saving is always ≥ 0** — the base subscription is identical
whether members buy individually or pool, so every dollar saved is overage the
pool absorbed. That is why it is safe to put the number in front of a member.

### Operational seam (be honest with the co-op)

Until OD-025 lands a first-class `COOP` `PlanTier` + a Stripe pooled price, a
modelled co-op still bills as N individual Stripe subscriptions. Pooled overage
relief is a **reconciliation/credit the co-op admin applies**, computed from
`coopQuote`, not an automatic Stripe line item. State this plainly to the co-op;
do not imply automatic pooled invoicing before OD-025.

---

## 5. Governance — the shared audit chain

The audit chain is the co-op's shared, member-verifiable ledger. Every
security-relevant event (agent register/revoke, policy create/revoke, denials)
is appended, hash-chained, and signed.

- **Any member can verify the whole chain offline** against
  `/.well-known/audit-signing-key` (JWKS). No member has to trust the co-op
  admin's word that the log wasn't edited — the chain breaks if it was.
- **Redaction is chain-preserving.** GDPR Art. 17 erasure nulls PII columns but
  pins a permanent meta-event (ADR-0006), so a member's right-to-erasure never
  silently rewrites history.
- **Retention** defaults to 7 years (OD-004) — the SOC2 / financial-audit floor
  most cooperatives' members will themselves be held to.

### Open governance decision — OD-027 (threshold signing)

Today the audit chain is signed by a **single** key (operator/KMS). For a
cooperative that wants no single party — not even the admin — able to sign the
shared ledger, an **M-of-N threshold-signing** scheme over the audit key is the
natural upgrade. This is **planned / operator-gated (OD-027)**, deferred to the
first co-op that requires it. Until then, document to members that the signing
key is held by the co-op admin's KMS.

---

## 6. Policy autonomy per member

Each member governs its own agents:

- Default policy engine is `builtin` (`Principal.policyEngine`, OD-013) — a
  member gets scoped, time-bounded, revocable policies with no policy language
  to learn.
- A member that wants to author its own rules opts into **Cedar** or **OPA**
  per-principal without affecting other members. Both engines are shipped as
  adapters (ADR-0012).

This is the cooperative property in the policy layer: shared plane, autonomous
member governance.

---

## 7. Adoption checklist (per co-op)

- [ ] Topology chosen (A / B; C is planned — don't promise it)
- [ ] API + dashboard deployed, DNS + IdP wired (LAUNCH.md G-DOMAIN, G-AUTH0)
- [ ] Audit signing key in KMS; JWKS reachable at `/.well-known/audit-signing-key`
- [ ] Each member principal created + isolated; keys issued
- [ ] Each member registered ≥1 agent + policy; `cerniq doctor` green
- [ ] Base tier + seat count chosen; `coopQuote` reviewed with the co-op admin
- [ ] Billing seam explained (reconciliation credit until OD-025)
- [ ] Governance model agreed (single-key today; OD-027 threshold if required)
- [ ] A member has independently verified the audit chain offline (proof of the
      no-single-trust property)

---

## 8. Known gaps (do not paper over)

| Gap                                                        | State           | Tracking                |
| ---------------------------------------------------------- | --------------- | ----------------------- |
| First-class `COOP` PlanTier + Stripe pooled price          | planned         | OD-025                  |
| Per-member admin-dues default                              | undecided       | OD-026                  |
| Threshold / M-of-N audit signing                           | planned         | OD-027                  |
| Federated cross-instance JWKS trust (Topology C)           | planned         | OD-025 follow-up        |
| Shared _rate_ limit (vs shared _quota_) at verify hot path | not built       | ADR-0015 § Consequences |
| Mixed-tier co-ops (some DEV, some GROWTH seats)            | out of scope v1 | ADR-0015 § Neutral      |

---

_CERNIQ · Cooperative adoption · authored 2026-07-23 · see ADR-0015_
