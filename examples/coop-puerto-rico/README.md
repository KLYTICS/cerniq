# CERNIQ — Puerto Rico cooperative federation demo

_Una federación de cooperativas de ahorro y crédito compartiendo un solo CERNIQ._

A federation of Puerto Rico **cooperativas de ahorro y crédito** (credit unions —
the kind [COSSEC](https://www.cossec.pr.gov/) supervises) shares one CERNIQ
deployment. Each cooperativa is an isolated principal; its AI agent authorizes
member **loan disbursements**, every authorization is cryptographically verified,
and each one lands in the shared, member-verifiable audit chain.

This is the demoable end of the [cooperative model](../../docs/COOP_ADOPTION.md)
(ADR-0015). It shows the three things a co-op buys:

| Property         | Shown here                                                                    |
| ---------------- | ----------------------------------------------------------------------------- |
| **Isolation**    | each cooperativa uses its own key and sees only its own agents/policies/audit |
| **Verification** | in-policy disbursement → APPROVED; over-cap → DENIED (spend limit)            |
| **Shared audit** | each cooperativa exports its COSSEC audit slice (signed NDJSON)               |

There are two halves — run either or both.

---

## 1. The number (no infrastructure — runs anywhere)

The treasurer's question is "what does pooling save us?" Compute it from the
**tested** billing economics (`apps/api/src/modules/billing/coop.ts`, ADR-0015):

```sh
pnpm --filter @cerniq/api run coop:quote -- --preset puerto-rico
```

You'll see six cooperativas, their pooled quota, and the pooled-vs-individual
cost. The saving is always ≥ 0 — the base subscription is identical either way,
so every dollar saved is overage the pool absorbed. No database, no API.

---

## 2. The live verify (against a running CERNIQ)

### Prerequisites

Boot the dev stack (Postgres 16 + Redis 7) and seed principals + keys:

```sh
# from repo root
docker compose -f infra/dev/docker-compose.dev.yml --env-file infra/dev/.env up -d --build
pnpm --filter @cerniq/api prisma:deploy          # apply migrations
pnpm --filter @cerniq/scripts seed:demo          # mints cerniq_sk_… keys, printed to stdout
```

`seed:demo` prints management API keys. Each key is a cooperativa's isolation
boundary.

### Run

Run from the repo root with `tsx` (the same way the other `examples/` run —
they resolve `@cerniq/sdk` from the built workspace, not from a separate
install). One cooperativa (minimal):

```sh
pnpm -w exec tsx examples/coop-puerto-rico/src/scenario.ts
# with: CERNIQ_API_KEY=cerniq_sk_…
```

The full federation — pass the keys the co-op admin issued per member:

```sh
CERNIQ_COOP_KEYS='[
  {"name":"Coop. A/C de San Juan","city":"San Juan","apiKey":"cerniq_sk_…","verifyKey":"cerniq_vk_…"},
  {"name":"Coop. A/C de Ponce","city":"Ponce","apiKey":"cerniq_sk_…"}
]' pnpm -w exec tsx examples/coop-puerto-rico/src/scenario.ts
```

> The instantly-runnable piece is the **quote** above (§1) — it needs no API.
> This live scenario needs a running CERNIQ; it mirrors `examples/node-quickstart`
> and is verified against the `@cerniq/sdk` type surface. Once the SDKs are
> published (see [`docs/RELEASE_WAVE_01.md`](../../docs/RELEASE_WAVE_01.md)),
> swap the `workspace:*` dependency for the published `@cerniq/sdk` and this
> runs from a standalone clone.

### What it does, per cooperativa

1. Registers a loan-authorization agent (Ed25519 keypair minted locally — the
   private key never leaves the process).
2. Creates a loan-disbursement policy: `$5,000`/transaction cap, scoped to the
   core-banking domain.
3. Signs + verifies a `$3,200` disbursement → **APPROVED**.
4. Signs + verifies a `$9,500` disbursement → **DENIED** (`SPEND_LIMIT_EXCEEDED`).
5. Exports the cooperativa's COSSEC audit slice (`GET /v1/audit-events/export`,
   NDJSON) — scoped to that principal by the API-key guard.

---

## Env reference

| Var                 | Default                 | Purpose                                             |
| ------------------- | ----------------------- | --------------------------------------------------- |
| `CERNIQ_API_BASE`   | `http://localhost:4000` | CERNIQ API origin                                   |
| `CERNIQ_COOP_KEYS`  | —                       | JSON array of `{ name, city, apiKey, verifyKey? }`  |
| `CERNIQ_API_KEY`    | —                       | single-cooperativa fallback                         |
| `CERNIQ_VERIFY_KEY` | —                       | verify-only key for the single-cooperativa fallback |

---

## Notes

- **Isolation is real**, not simulated: each key is a distinct principal. A
  cooperativa's key cannot read another's rows (CLAUDE.md invariant 5).
- **COSSEC framing** is illustrative. The audit chain + 7-year retention + NDJSON
  export are the mechanics a Puerto Rico cooperative regulator (or its members)
  would use; the specific report format is a co-op onboarding detail.
- **Cooperativa names** are descriptive placeholders, not real institutions.
- Full runbook + talk track: [`docs/demos/PUERTO_RICO.md`](../../docs/demos/PUERTO_RICO.md).
- How to get access + first verify: [`docs/ACCESS.md`](../../docs/ACCESS.md).
