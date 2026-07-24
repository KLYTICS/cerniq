# ADR-0017 — Federated cross-instance trust (Topology C)

**Status**: proposed (resolver scaffold landed; wiring gated on demand)
**Date**: 2026-07-23
**Deciders**: operator (Erwin Kiess-Alfonso)
**Relates**: ADR-0015 (cooperative tenancy — Topology C), ADR-0003 (portable verify path), `docs/COOP_ADOPTION.md` §2

## Context

`docs/COOP_ADOPTION.md` describes three cooperative topologies. Topology A
(one shared instance) and Topology B (shared control plane, member-run verify
edges) are shipped. **Topology C — fully federated** — is marked _planned_: each
member self-hosts its own CERNIQ, and members cross-verify each other's agent
tokens by trusting each other's published JWKS. This is the most
decentralisation-aligned shape and maps onto CERNIQ's own canonical-repo model
(Radicle-seeded, mirrored).

The missing primitive is a **trust decision**: given a token minted by _some_
CERNIQ instance, which peer's JWKS (if any) is this instance willing to verify it
against? Today `CerniqVerifier` assumes a single issuer/JWKS. Federation needs a
first-class, auditable trust list and a resolver that routes a token's
`issuer`/`kid` to the right — and only a trusted — peer.

## Decision

Introduce a **pure federation trust-list resolver**, scaffolded (not wired) at
`packages/verifier-rp/src/federation.ts`, exported additively from the package
index:

1. **Trust list is explicit and validated.** `FederationTrustList` is a set of
   `FederationPeer`s (`instanceId`, `issuer`, HTTPS `jwksUrl`, optional pinned
   `kids`, `enabled`) plus the local `self` issuer. `validateTrustList` rejects
   duplicate instanceIds, colliding issuers, a peer reusing the `self` issuer,
   and non-HTTPS JWKS URLs — a federation misconfig is a security event, so it
   throws rather than warns.

2. **Resolution fails closed.** `resolvePeer(list, { issuer, kid })` returns a
   peer + JWKS URL only when an _enabled_ peer's issuer matches, the origin is
   not the local `self` issuer (no self-trust loop), and — when the peer pins
   `kids` — the token's `kid` is in the pin. A kid-pinned peer presented an
   absent/unpinned kid does **not** resolve.

3. **Pure and portable.** No I/O, no Node APIs — the resolver is edge-safe
   (packages/CLAUDE.md portability invariant). It decides _which JWKS URL to
   trust_; the existing `JwksClient` fetch + `verifyEdDSA` do the crypto. This
   preserves ADR-0003 (portable verify path): the trust decision is a pure
   function a worker can run.

4. **Not wired.** `CerniqVerifier` is unchanged. Wiring — federation-aware key
   resolution + peer revocation propagation — is gated on the first federation
   deployment asking for it.

### Integration plan (when Topology C is demanded)

- `CerniqVerifierConfig` gains an optional `federation?: FederationTrustList`.
- On verify, parse the JWS header/claims → `resolvePeer(list, { issuer, kid })`.
  If it resolves, fetch that peer's JWKS via `JwksClient` (SWR-cached per URL,
  warm with `trustedJwksUrls`) and verify against it; if it does not resolve and
  the issuer isn't local, fail with a typed `VerifyError` (untrusted issuer).
- **Revocation across instances**: each peer keeps its own `/status` +
  revocation feed; the local `RevocationCache` is keyed per peer so one member's
  revocation cannot be spoofed by another. The signed-list primitive for a peer
  publishing revocations is **scaffolded** in
  `packages/verifier-rp/src/federation-revocation.ts` (`SignedRevocationList`,
  `verifyRevocationList` — Ed25519-signed, freshness-checked, fails closed on
  malformed/stale/invalid). Wiring it into `RevocationCache` + a publish endpoint
  on the producing side remains a follow-on.
- Audit: the local instance records which peer verified a cross-instance token
  (`relyingPartyId`-style attribution), so the chain shows federation activity.

## Consequences

### Positive

- **No central registry.** Trust is an explicit, member-controlled list — the
  decentralised property a federation wants. Adding/removing a peer is a config
  change, auditable and reversible.
- **Fails closed by construction.** Unknown issuer, disabled peer, self-loop, or
  kid-pin miss all return `null` → no verification against an untrusted key.
- **Portable.** Pure resolver runs at the edge; honours ADR-0003.
- **Additive.** New exports only; the single-issuer path is untouched, so
  existing `@cerniq/verifier-rp` consumers are unaffected.

### Negative

- **Trust is manual (N²-ish).** Each member curates its peer list; a large
  federation wants tooling (a signed, shareable trust bundle) — a follow-on, not
  v1.
- **Key rotation coordination.** A peer rotating its `kid` must either leave
  `kids` unpinned (looser) or coordinate pin updates. The scaffold supports
  both; the operational policy is per-federation.
- **Revocation is only as fresh as each peer's feed.** Cross-instance revocation
  latency is bounded by cache TTLs; documented, not eliminated.

### Neutral

- Overlaps conceptually with the threshold-audit-signing cosigner set (ADR-0016)
  — both enumerate trusted peer keys — but they solve different problems (who may
  _seal the shared ledger_ vs. whose _agent tokens_ we verify). Kept separate.

## Alternatives considered

- **Central federation registry** (a hosted directory of instances + keys).
  Simplest discovery, but reintroduces a single trusted party — the opposite of
  the federation goal. Rejected.
- **DNS-based discovery** (`_cerniq-jwks` TXT/well-known per domain). Elegant
  auto-discovery, but trust would follow DNS control; a compromised/registrar-
  hijacked domain becomes trusted silently. Rejected for v1 in favour of an
  explicit list; could layer on later as a _discovery_ aid feeding a list the
  operator still approves.
- **Web-of-trust / transitive trust** (trust my peer's peers). Powerful but hard
  to reason about and to revoke; a mis-trusted third hop is invisible. Rejected;
  trust stays one hop, explicit.

## How to reverse

Delete `federation.ts` + spec and the index re-exports (additive, pure, unwired
— clean removal). If wiring had shipped, drop `federation` from
`CerniqVerifierConfig`; the single-issuer path is the default and is unchanged.

## References

- ADR-0015 §Topologies (A/B shipped, C planned), `docs/COOP_ADOPTION.md` §2
- ADR-0003 (portable verify path), packages/CLAUDE.md (edge portability)
- `packages/verifier-rp/src/federation.ts` (+ test), `jwks.ts`, `jwt.ts`, `revocation-cache.ts`
- `WORK_BOARD.md` (OD-025 follow-up: Topology C federation)
