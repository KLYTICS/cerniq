# CERNIQ — Cooperative Go-To-Market Doctrine

## Document 06 — Selling CERNIQ to cooperatives, collectives, and federations

### KLYTICS Internal | Version 1.0 | July 2026

> Extends Document 02 (`02_GTM_ADOPTION.md`) and Document 04
> (`04_COMMERCIAL_STRATEGY.md`) with the cooperative motion. The PLG flywheel,
> personas, and objection library in 02/04 still hold for the individual buyer;
> this document adds the _group_ buyer — a co-op admin buying on behalf of many
> member organisations.
>
> Implementation ground truth: ADR-0015, `apps/api/src/modules/billing/coop.ts`,
> `docs/COOP_ADOPTION.md`. Voice per `brand/README.md`: cryptographic not
> magical, neutral not bland, quiet confidence — no "enterprise-grade",
> "world-class", or "AI-powered".

---

## PART I — WHY COOPERATIVES ARE A DISTINCT MOTION

The individual PLG motion (Document 02) sells to one developer integrating one
app. The cooperative motion sells to an **administrator who buys once for many
members** and whose hardest problem is not features — it is _trust between
members who are not the same company_.

CERNIQ answers that problem structurally, not with a promise:

- It holds **only public keys**, so no member trusts the admin (or CERNIQ) with
  secrets.
- It isolates every member by `principalId`, so members cannot see each other.
- Its audit chain is **member-verifiable offline**, so governance needs no
  single trusted party.

A co-op admin who understands those three sentences has understood the pitch.

### The target cooperative (ICP)

| Trait                                                      | Why it qualifies                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 3–50 member organisations sharing infrastructure           | Big enough to pool usefully, small enough to move without committee paralysis |
| Members run AI agents that touch shared or member services | There is something to verify                                                  |
| Members are peers, not a parent + subsidiaries             | The no-single-trust property is worth money to them                           |
| Existing distrust of centralised vendors                   | Non-custodial + open audit is a _differentiator_, not a checkbox              |

Fits: developer collectives, data/compute cooperatives, industry consortia,
credit-union-style federations, DAO-adjacent operator groups, research networks,
and multi-tenant platform co-ops. Second wave (post first co-op): regulated
federations (FSI, health) that need the audit chain for their own compliance.

---

## PART II — THE WEDGE

Lead with the same beachhead as Document 02 — **MCP tool-call verification** —
because it is the lowest-friction "aha" and it works per-member before the co-op
commits to anything. Sequence:

1. **One member, one agent, one verify.** A single member runs
   `examples/ai-platform-tool-call` against a shared pilot instance and sees
   `{ valid: true, trustScore: … }`. No co-op decision required yet.
2. **A second member verifies the first member's audit trail offline.** This is
   the moment the _cooperative_ value lands — a peer proves, without trusting
   the admin, that the log is intact.
3. **The admin runs `coopQuote`** on the pilot's real usage and sees the pooled
   number. Now it is a commercial conversation.

The wedge is deliberately per-member-first: the co-op does not have to believe
the model before any single member has felt it.

---

## PART III — POSITIONING & MESSAGING

**One-line positioning** (co-op variant of the platform line):

> Shared verification infrastructure that no single member — not even the
> administrator — has to be trusted to run honestly.

**The three-sentence pitch** (memorise this, it is the whole sale):

> CERNIQ holds only public keys, so no member gives up its secrets. Every
> member is isolated, so members never see each other. The audit log is signed
> and any member can verify it offline, so the co-op governs itself without a
> trusted middle. — _Verified. Or it didn't happen._

**Message by who's in the room:**

| In the room              | What they care about                                         | Lead with                                                                 |
| ------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Co-op admin / ops        | "Can I run this without becoming the single point of trust?" | Non-custodial + offline-verifiable audit + managed deploy                 |
| A skeptical member       | "Why should I trust the shared instance?"                    | You don't — verify the chain yourself; your keys never leave you          |
| Finance / treasurer      | "What does pooling actually save us?"                        | `coopSavingsVsIndividual` — a provably non-negative number                |
| A member's security lead | "Isolation? Revocation? Retention?"                          | per-`principalId` isolation, revocable scoped policies, 7-yr signed audit |

**What NOT to say** (brand voice + honesty): don't call it "enterprise-grade",
don't imply automatic pooled Stripe invoicing before OD-025, don't promise
federated cross-instance trust (Topology C) as available today.

---

## PART IV — PRICING NARRATIVE FOR CO-OPS

The pooled model (ADR-0015) is the commercial story. The narrative arc:

1. **"You already pay per seat."** Each member is a seat on a metered tier
   (DEVELOPER $49 / GROWTH $299). Nothing new.
2. **"Pooling makes your idle quota work."** Buying individually, a member pays
   overage the moment it crosses its own quota — even while a neighbour's quota
   sits unused. Pooled, the co-op only pays overage when the _whole group_ runs
   out.
3. **"Here is your number."** Run `coopSavingsVsIndividual` on real pilot usage.
   Because the base subscription is identical either way, the saving is _purely_
   avoided overage — always ≥ 0. No asterisk.
4. **"Dues are yours to set."** Optional per-member admin dues (OD-026) cover
   the co-op's own ops; CERNIQ doesn't dictate them.

Honesty seam to disclose (see `docs/COOP_ADOPTION.md` §4): until OD-025 lands a
first-class `COOP` tier + Stripe pooled price, pooled relief is a reconciliation
credit the admin applies, not an automatic invoice line. Say so.

---

## PART V — OBJECTION HANDLING (CO-OP SPECIFIC)

These extend Document 02 Part VII (which already covers "I'll just use OAuth",
"won't Google build this", etc.). Co-op-specific ones:

**"Why would our members trust one shared instance?"**
They don't have to. Keys never leave a member; the audit chain is verifiable
offline by each member independently. Trust is in the math, not the admin.

**"What happens to a member's data if they leave the co-op?"**
Their principal is isolated and revocable; their agents can be revoked
immediately. Their audit rows remain in the append-only chain (that's the point
of an audit log) but their PII can be redacted chain-preservingly (ADR-0006).

**"Pooling sounds like the heavy user free-rides on the light users."**
Overage is split in proportion to consumption (`splitOverage`), so a heavy user
pays its share of any pool overage. Pooling removes _waste_, it doesn't
socialise cost. A fair-share-excess variant exists if the co-op wants stricter
discipline (ADR-0015).

**"We're a decentralised group — a central control plane is the wrong shape."**
Two answers. Topology B lets each member run its own verify edge offline, so the
central API is not in the critical path of a verify decision. Topology C (fully
federated) is the roadmap (OD-025 follow-up) — say it's planned, not shipped.

**"Who signs the shared audit log?"**
Today, the co-op admin's KMS key. If the co-op needs no single signer, M-of-N
threshold signing is the planned upgrade (OD-027). Don't overstate it.

---

## PART VI — THE PILOT MOTION

The cooperative sale is a pilot, not a demo. A repeatable 4-week shape:

- **Week 1 — one member, one verify.** Stand up a shared pilot (Topology A,
  `docs/COOP_ADOPTION.md` §3.1). One member hits the aha moment.
- **Week 2 — a second member + an offline audit verification.** The
  no-single-trust property becomes real to a peer.
- **Week 3 — real usage accrues.** Members run their actual agent traffic
  through the pilot; usage data becomes the quote input.
- **Week 4 — the quote.** Admin + treasurer see `coopQuote` /
  `coopSavingsVsIndividual` on their own numbers. Governance model (single-key
  vs OD-027) agreed. Convert to a paid shared instance.

Exit criteria to convert: ≥2 members have registered agents, ≥1 member has
independently verified the chain, and the admin has seen a pooled saving on real
usage.

---

## PART VII — WHAT'S SHIPPED VS. WHAT SELLS THE ROADMAP

Sell what's real; name the roadmap as roadmap.

| Claim                                                       | State                      |
| ----------------------------------------------------------- | -------------------------- |
| Non-custodial, public-key-only                              | shipped                    |
| Per-member isolation                                        | shipped                    |
| Offline-verifiable signed audit chain                       | shipped                    |
| Pooled-quota economics + savings math                       | shipped (`coop.ts`)        |
| Per-member Cedar/OPA policy autonomy                        | shipped (adapters)         |
| Member-run offline verify edge (Topology B)                 | shipped (`verifier-rp`)    |
| First-class `COOP` tier + automatic pooled Stripe invoicing | planned — OD-025           |
| M-of-N threshold audit signing                              | planned — OD-027           |
| Fully federated cross-instance trust (Topology C)           | planned — OD-025 follow-up |

---

## References

- `docs/spec/02_GTM_ADOPTION.md` (PLG flywheel, channels, base objection library)
- `docs/spec/04_COMMERCIAL_STRATEGY.md` (personas, sales motions, RevOps)
- ADR-0015 (cooperative tenancy + pooled billing)
- `docs/COOP_ADOPTION.md` (the how-to-adopt companion)
- `apps/api/src/modules/billing/coop.ts` (the quote/savings math)
- `brand/README.md` (voice rules this document obeys)
- `OPERATOR_DECISIONS.md` OD-025 / OD-026 / OD-027
