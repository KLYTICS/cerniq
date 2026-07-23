# CERNIQ — Puerto Rico cooperative demo runbook

> **Purpose**: a complete, repeatable demo of CERNIQ as the shared verification
> layer for a Puerto Rico cooperative federation — the credit-union
> (_cooperativa de ahorro y crédito_) case COSSEC supervises. This is the
> operator's script: what to run, what it prints, and what to say.
>
> **Runnable code**: [`examples/coop-puerto-rico`](../../examples/coop-puerto-rico)
> · **Quote CLI**: `apps/api/scripts/coop-quote.ts` · **Model**: ADR-0015 ·
> **Adoption**: [`COOP_ADOPTION.md`](../COOP_ADOPTION.md) ·
> **Access**: [`ACCESS.md`](../ACCESS.md)
>
> **Honesty rule** (docs/CLAUDE.md): the quote runs today with no infra; the
> live verify scenario runs against a CERNIQ you stand up; COSSEC report
> formatting is illustrative; cooperativa names are placeholders.

---

## 1. The story in one paragraph

A federation of Puerto Rico cooperativas de ahorro y crédito shares one CERNIQ.
Each cooperativa runs an AI agent that authorizes member **loan disbursements**.
Every authorization is cryptographically verified against a scoped, revocable
policy; approvals and denials land in a shared, append-only audit chain that any
member — or COSSEC — can verify offline. The cooperativas **pool** their verify
quota, so the federation only pays overage when the whole group runs out, not
each time one cooperativa spikes. No cooperativa hands its keys to the
administrator, and no cooperativa can see another's members.

That paragraph is the demo. Everything below proves each clause.

---

## 2. Who's in the room, and what each one needs to see

| Persona               | Their question                                                    | The moment that answers it                                      |
| --------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| **Cooperativa admin** | "Can we share one system without trusting the federation office?" | Keys minted locally; the federation office never sees them      |
| **Treasurer / CFO**   | "What does pooling actually save?"                                | The quote: individual vs pooled, a provably non-negative number |
| **COSSEC auditor**    | "Can I verify what happened without trusting you?"                | Offline audit-chain verification against the public signing key |
| **Member's IT lead**  | "What stops a runaway agent?"                                     | The over-cap disbursement → DENIED live                         |

---

## 3. Track 1 — the number (no infrastructure)

The fastest, always-works demo. Run from the repo root:

```sh
make demo-pr
# or:  pnpm --filter @cerniq/api run coop:quote -- --preset puerto-rico
```

**Expected output** (six DEVELOPER seats, one heavy month):

```
  Total verifies                                   235,000
  Pooled quota (seats × per-seat quota)            300,000
  Base subscription  6 seats × $49.00   = $294.00
  BUY INDIVIDUALLY vs. POOL ON THE CO-OP
    Bought individually (each pays its own overage)   $336.40
    Pooled on the cooperative                          $294.00
    ── Saved this month ────────────────────────────── $42.40  (12.6%)
    Overage absorbed by idle quota: 53,000 verifies
```

**Talk track**: "San Juan and Bayamón each blew past their own 50,000-verify
quota. Bought separately, they'd each pay overage — $42.40 this month — while
Ponce, Caguas, Mayagüez, and Arecibo left 71,000 verifies of quota unused.
Pooled, that idle quota absorbs the spike and the overage disappears. The base
cost is identical either way, so the saving is pure waste removed — it can never
be negative. That's proven in the tests, not asserted in a slide."

Change the inputs to a co-op's real numbers:

```sh
pnpm --filter @cerniq/api run coop:quote -- --tier GROWTH --members 620000,410000,90000
```

The math is the canonical, tested `apps/api/src/modules/billing/coop.ts`
(ADR-0015) — the demo number and the platform number cannot drift.

---

## 4. Track 2 — the live verify + audit

Shows isolation, a real approve, a real deny, and the COSSEC audit slice.

### 4.1 Bring it up (one command)

```sh
make demo-pr-full
```

This boots Postgres + Redis, applies migrations, seeds principals and prints
`cerniq_sk_…` management keys, starts the API on `:3000`, and waits for
`/v1/health/ready`. (Manual step-by-step is in the example README and §7 below.)

### 4.2 Run the scenario

Using a key the seed step printed:

```sh
CERNIQ_API_KEY=cerniq_sk_… CERNIQ_API_BASE=http://localhost:3000 \
  pnpm exec tsx examples/coop-puerto-rico/src/scenario.ts
```

For the full federation, pass a key per cooperativa in `CERNIQ_COOP_KEYS`
(JSON array — see the example README).

### 4.3 What it does, per cooperativa

1. **Register** a loan-authorization agent. The Ed25519 private key is minted in
   the process and never sent to CERNIQ — say this out loud; it's the whole
   non-custodial claim.
2. **Create** a loan-disbursement policy: `$5,000`/transaction cap, scoped to the
   core-banking domain.
3. **Approve**: sign + verify a `$3,200` disbursement → `valid: true`.
4. **Deny**: sign + verify a `$9,500` disbursement → `valid: false`,
   `denialReason: SPEND_LIMIT_EXCEEDED`. This is the runaway-agent stop, live.
5. **Audit**: export the cooperativa's slice
   (`GET /v1/audit-events/export`, signed NDJSON), scoped to that principal.

### 4.4 Prove isolation (do this in front of the room)

Run the scenario with cooperativa A's key, then export with cooperativa B's key.
B's export contains only B's rows. The boundary is `principalId`, enforced to the
database — not a UI filter.

---

## 5. The COSSEC / audit moment

The audit chain is the cooperative's shared, no-single-trust ledger:

- **Offline verification**: a COSSEC auditor (or any member) pulls the NDJSON
  export and verifies the hash chain + signature against the public key at
  `/.well-known/audit-signing-key`. If a single row was altered, the chain
  breaks. Walk this with `pnpm --filter @cerniq/scripts run audit-verify-chain`.
- **Retention**: 7 years by default (OD-004) — the floor a regulated cooperativa
  is already held to.
- **Erasure without rewriting history**: a member's PII can be redacted
  chain-preservingly (ADR-0006); the redaction itself is a pinned audit event.

> The specific COSSEC report layout is an onboarding detail, not a platform
> feature. What the platform gives you is the signed, exportable, offline-
> verifiable evidence a regulator's format is built from.

---

## 6. Governance framing (the co-op's own decision)

- **Today**: the audit chain is signed by the federation's KMS key. Disclose
  this to members; the offline-verifiable chain already prevents silent
  tampering.
- **Planned (OD-027)**: M-of-N threshold signing, so no single party — not even
  the federation office — can sign the shared ledger alone. Offer this as the
  roadmap for a federation that requires it; don't present it as shipped.

Billing seam to disclose (OD-025): until a first-class cooperative tier lands,
pooled relief is a reconciliation credit the federation applies from the quote,
not an automatic Stripe line. Say so.

---

## 7. Manual bring-up (if you skip `make demo-pr-full`)

```sh
docker compose -f infra/dev/docker-compose.dev.yml --env-file infra/dev/.env up -d --build
pnpm --filter @cerniq/api prisma:deploy
pnpm --filter @cerniq/scripts seed:demo     # copy the printed cerniq_sk_… keys
pnpm --filter @cerniq/api dev               # API on :3000
```

---

## 8. Troubleshooting

| Symptom                                      | Cause                                | Fix                                                                                       |
| -------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `coop:quote` prints nothing                  | wrong filter                         | run from repo root; use `--filter @cerniq/api`                                            |
| scenario: `ERR_MODULE_NOT_FOUND @cerniq/sdk` | example not workspace-linked         | build the SDK (`pnpm --filter @cerniq/sdk build`); run via `pnpm exec tsx` from repo root |
| scenario: connection refused                 | API not up                           | `make demo-pr-full` or start `pnpm --filter @cerniq/api dev`                              |
| `CERNIQ_API_KEY is required`                 | no key                               | `pnpm --filter @cerniq/scripts seed:demo` and copy a `cerniq_sk_…`                        |
| audit export shows `0 events`                | export route/env in this environment | non-fatal for the demo; the verify decisions still print                                  |
| over-cap call shows APPROVED                 | policy cap not applied               | confirm the policy `maxPerTransaction` and that the amount exceeds it                     |

---

## 9. What's shipped vs illustrative

| Element                                                | State                                         |
| ------------------------------------------------------ | --------------------------------------------- |
| Pooled-billing quote + savings math                    | shipped, tested (`coop.ts`, 25 tests)         |
| Isolation by `principalId`                             | shipped                                       |
| Approve / deny verify decisions                        | shipped                                       |
| Signed, offline-verifiable audit chain + NDJSON export | shipped                                       |
| Live scenario code                                     | shipped (type-verified against `@cerniq/sdk`) |
| COSSEC report format                                   | illustrative — onboarding detail              |
| Cooperativa names                                      | placeholders, not real institutions           |
| First-class cooperative Stripe tier                    | planned — OD-025                              |
| Threshold audit signing                                | planned — OD-027                              |

---

_CERNIQ · Puerto Rico demo runbook · authored 2026-07-23 · see ADR-0015_
