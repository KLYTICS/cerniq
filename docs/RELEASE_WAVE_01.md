# CERNIQ — Release Wave 01: "adoptable by a cooperative"

> **What this is**: the first concrete, ordered wave that takes CERNIQ from
> _code-green-locally_ to _a cooperative can actually adopt it_. It is a
> sequencing overlay on `LAUNCH.md` — it does not repeat commands, it names the
> minimal ordered set and the gate at each step. `LAUNCH.md` remains the
> authoritative command + rollback reference; each step here links to its §.
>
> **Owner**: operator (Erwin). **Status**: planning — check boxes as steps land.
>
> **The honest headline** (see `docs/SESSION_HANDOFF.md`): the code for Phase 1
> is built. Everything blocking this wave is a **credential / DNS / publish**
> task, not engineering — except one deliberate product sign-off (BATE, OD-001/
> OD-002).

---

## 0. Why this ordering

Every "install CERNIQ" instruction is dishonest until the registry it names is
live. So the wave publishes the client surfaces and deploys the API **together**,
before pointing any co-op at a quickstart. Ordering rule:

> **API live → SDKs/MCP published → docs point at real installs → co-op pilot.**

A co-op pilot (`docs/COOP_ADOPTION.md` §3) cannot start honestly before the
first three land.

---

## 1. Operator prerequisites (blockers — all credential/infra, not code)

None of these are engineering work. They gate the wave; do them first.

| #      | Prerequisite                                                | Gate in LAUNCH.md | Decision ref                       |
| ------ | ----------------------------------------------------------- | ----------------- | ---------------------------------- |
| P1     | Auth0 tenant + env vars                                     | G-AUTH0           | OD-015                             |
| P2     | Stripe price IDs populated (Free/Dev/Team/Scale)            | G-STRIPE          | OD-003 (decided; IDs still needed) |
| P3     | `NPM_TOKEN` (or OIDC trusted publisher) for `@cerniq` scope | G-PUBLISH         | OD-023                             |
| P4     | PyPI trusted publisher for `cerniq`                         | G-PUBLISH         | LAUNCH §8.1                        |
| P5     | DNS: `api.` / `app.` / `docs.cerniq.io`                     | G-DOMAIN          | OD-022 (docs)                      |
| P6     | Audit signing key in env/KMS                                | G-KMS             | OD-014 (env-var default accepted)  |
| **P7** | **BATE weights + cold-start signed off**                    | —                 | **OD-001 / OD-002**                |

> P7 is the one _decision_, not a credential. Defaults ship if silent, but trust
> scoring is a headline product claim and a co-op treasurer will ask how the
> number is computed. Sign it off deliberately before the co-op pitch (Part IV
> of `docs/spec/06_COOPERATIVE_GTM.md`).

---

## 2. The wave (ordered)

### Step 1 — Pre-flight gate

- [ ] `LAUNCH.md` §3 pre-flight PASS (branch/tree clean, `pnpm doctor:full`
      green, build artifacts, `scripts/publish-dry-run.ts` green).

### Step 2 — Deploy the API

- [ ] `LAUNCH.md` §4 (Railway): provision → env → deploy → migrate (`prisma migrate deploy`) → `scripts/launch-smoke.sh api`.
- **Gate**: `/v1/health/ready`, `/metrics`, and
  `/.well-known/audit-signing-key` all 200. The JWKS endpoint being live is
  the specific prerequisite for a co-op member to verify the chain offline
  (`docs/COOP_ADOPTION.md` §5).

### Step 3 — Publish the client surfaces (one release)

- [ ] `LAUNCH.md` §7 (npm): `@cerniq/sdk`, `@cerniq/types`,
      `@cerniq/verifier-rp`, `@cerniq/mcp-server`, `@cerniq/mcp-bridge`.
- [ ] `LAUNCH.md` §8 (PyPI): `cerniq`.
- [ ] `LAUNCH.md` §9 (GitHub Releases + brew): `cerniq` CLI.
- **Gate**: each surface's `scripts/launch-smoke.sh <surface>` green (npm view /
  pip install / brew install round-trip). `@cerniq/verifier-rp` is the
  surface a member's relying party ships (Topology B), so its publish is a
  co-op prerequisite, not a nice-to-have.

### Step 4 — Point docs + dashboard at the live plane

- [ ] `LAUNCH.md` §5: `docs.cerniq.io` subdomain + remove the lychee exclude
      (OD-022) so internal anchors validate honestly.
- [ ] `LAUNCH.md` §6: dashboard on Vercel behind Auth0, `app.cerniq.io`.
- **Gate**: docs quickstart install lines now resolve to real published
  packages; dashboard login → agents/policies/audit smoke green.

### Step 5 — Cooperative pilot readiness

- [ ] `docs/COOP_ADOPTION.md` §7 adoption checklist reviewed.
- [ ] `coopQuote` / `coopSavingsVsIndividual` (`apps/api/src/modules/billing/coop.ts`) dry-run against sample member usage — sanity-check the pitch number before it's in front of a co-op.
- [ ] Billing seam disclosed (reconciliation credit until OD-025).
- **Gate**: a pilot co-op can complete `docs/COOP_ADOPTION.md` §3 end-to-end on
  the live plane.

---

## 3. Definition of done for Wave 01

- API live and smoked; JWKS reachable.
- All client surfaces published and install-smoked.
- Docs + dashboard on the live plane; no dishonest install lines.
- One co-op can run the adoption playbook against production.
- P7 (BATE) signed off, not defaulted-by-silence, before the first co-op pitch.

Everything past this — first-class `COOP` tier (OD-025), threshold audit signing
(OD-027), edge verify at $5K MRR — is Wave 02+, tracked in `WORK_BOARD.md`.

---

## 4. Cross-references

| For                                 | See                               |
| ----------------------------------- | --------------------------------- |
| Commands, env, rollback per surface | `LAUNCH.md` §§3–9                 |
| Credentials sequencing              | `docs/CREDENTIALS_BOOTSTRAP.md`   |
| Production gate criteria            | `docs/PRODUCTION_CHECKLIST.md`    |
| Co-op adoption                      | `docs/COOP_ADOPTION.md`           |
| Co-op pitch                         | `docs/spec/06_COOPERATIVE_GTM.md` |
| Open operator decisions             | `OPERATOR_DECISIONS.md`           |

---

_CERNIQ · Release Wave 01 · authored 2026-07-23_
