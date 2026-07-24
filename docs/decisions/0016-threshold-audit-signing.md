# ADR-0016 — Threshold (M-of-N) audit signing

**Status**: proposed (scaffold landed; integration gated on OD-027 + a co-op key ceremony)
**Date**: 2026-07-23
**Deciders**: operator (Erwin Kiess-Alfonso)
**Relates**: OD-027, ADR-0005 (audit-chain canonicalization), ADR-0011 (KMS key rotation), ADR-0015 (cooperative tenancy)

## Context

CERNIQ's audit chain is append-only and signed by a **single** key resolved by
`AuditSignerService` (KMS → env → ephemeral, ADR-0011). Any member — or a
regulator — can verify the chain offline against the public key at
`/.well-known/audit-signing-key`, so silent tampering is already detectable.

A cooperative (ADR-0015) raises a stronger governance bar: some federations want
**no single party — not even the federation administrator — able to sign the
shared ledger alone**. OD-027 tracks this. A single operator KMS key cannot
express "M of the N member organisations must agree to seal a batch."

The obstacle is cryptographic: **Ed25519 is not natively threshold-aggregatable**.
There is no stdlib way to combine partial Ed25519 signatures into one. We must
either adopt a threshold-signature scheme (e.g. FROST) — a new, exotic crypto
dependency — or express the quorum with ordinary signatures.

## Decision

Adopt **M-of-N detached co-signatures** over the canonical audit-root message as
the default threshold scheme, scaffolded (not wired) in
`apps/api/src/common/crypto/threshold-audit-signer.ts`:

1. **Scheme.** Each authorized cosigner produces a _standard Ed25519 signature_
   over the same canonical audit-root message (the batch/root hash). A verifier
   accepts the root iff **at least M distinct, trusted cosigners** produced a
   valid signature. Every signature verifies with the existing audited Ed25519
   utility — no new curve, no new crypto library (CLAUDE.md: one curve, existing
   utilities, no casual crypto deps).

2. **Verification is the security-critical, fully-implemented part.**
   `verifyThresholdCosignatures(message, cosignatures, config, verify)` enforces,
   with no silent weakening: unknown cosigners never count (`unknown-cosigner`),
   one vote per cosigner even under a replayed blob (`duplicate`), invalid
   signatures rejected (`invalid-signature`), and `quorumMet` iff distinct valid
   signers ≥ M. `validateThresholdConfig` rejects any policy where quorum is
   unreachable (M > N) or ambiguous (duplicate ids, empty keys). 13 paired tests.

3. **Producing side is a seam, not an implementation.** `ThresholdAuditSigner`
   is the interface `AuditSignerService` would depend on. The shipped default,
   `SingleKeyThresholdSigner`, is a **quorum of one** that delegates to today's
   single Ed25519 sign — introducing the seam changes nothing. Orchestrating the
   real cosigner network (collecting M signatures from member KMSes) is the
   operator's integration, gated behind `CERNIQ_AUDIT_THRESHOLD_ENABLED`.

4. **Not wired.** No change to `AuditSignerService`, `audit-chain.util.ts`, or
   the hot audit path in this ADR. The chain keeps its single-key signer until a
   cooperative completes a key ceremony and the operator flips the flag.

### Integration plan (when OD-027 lands)

- `AuditSignerService` gains a threshold branch: when the flag is on, it holds a
  `ThresholdAuditSigner` that collects cosignatures per batch instead of a lone
  signature.
- `AuditEvent` (or a periodic Merkle root over a batch of events) carries the
  cosignature bundle + the `ThresholdConfig` id, so verification is reproducible.
- `/.well-known/audit-signing-key` JWKS lists **all N cosigner public keys** +
  the active `threshold` so third parties verify the quorum offline.
- The offline verify-side is **already shipped** in `@cerniq/audit-verifier`
  (`verifyThresholdRoot` / `verifyThresholdCosignatures`, portable @noble), so a
  regulator or co-op member can verify a quorum-sealed root offline today — even
  before the producing side is wired. It is parity-gated against this file
  (`tests/cross-package/threshold-verify-parity.spec.ts`) so the two can't drift.

### Key ceremony (operational, documented for the first co-op)

Each member generates its cosigner Ed25519 keypair locally (non-custodial,
ADR-0002), publishes only the public key, and the federation records the
`ThresholdConfig` (M, the N public keys) in an audit-pinned genesis event.

## Consequences

### Positive

- **No exotic crypto.** Reuses Ed25519 + the existing verifier; auditable with
  tools that already exist. The whole scheme is "M valid signatures from distinct
  trusted keys" — explainable to a regulator in one sentence.
- **No behavior change until opted in.** The single-key default is a quorum of
  one; the seam is safe to introduce.
- **Non-custodial quorum.** Members hold their own cosigning keys; the federation
  office cannot seal a batch alone.
- **Offline-verifiable.** The quorum verifies against the public keyset with no
  live service.

### Negative

- **Larger signatures.** M detached signatures instead of one (~64 bytes each).
  For a per-batch Merkle root this is negligible; for per-event signing it is
  not — hence the integration signs a **batch root**, not every event.
- **Liveness cost.** Sealing a batch needs M cosigners online. The integration
  must define a batching window + a degraded-mode policy (fail-closed: unsealed
  batches are pending, never silently single-signed).
- **Config is now security-critical state.** The `ThresholdConfig` must itself be
  pinned in the audit chain so a quorum can't be quietly lowered.

### Neutral

- FROST would give a single combined signature but adds a dependency and a
  distributed key-generation ceremony — heavier for the same trust property.

## Alternatives considered

- **FROST threshold Ed25519** (single aggregated signature). Cleaner wire
  format, but requires a vetted threshold-crypto library and a DKG ceremony.
  Rejected as default; revisit if signature size on a batch root ever matters or
  a customer mandates a single-signature format. The verify seam here would be
  replaced, not the concept.
- **Status quo (single KMS key).** Adequate for single-tenant and most co-ops
  (tamper-evidence already holds). Kept as the default; threshold is opt-in.
- **HSM with quorum-authenticated access (e.g. Shamir-split activation).**
  Protects the _key material_ but still yields one signer identity — it does not
  express "M distinct organisations agreed," which is the co-op requirement.
  Rejected as not meeting the governance goal.

## How to reverse

Delete `threshold-audit-signer.ts` + spec (pure, unwired — clean removal). If the
integration had shipped, disable `CERNIQ_AUDIT_THRESHOLD_ENABLED` to fall back to
the single-key signer; already-sealed batches remain verifiable against their
recorded config.

## References

- OD-027 (threshold audit signing decision)
- `apps/api/src/common/crypto/threshold-audit-signer.ts` (+ spec)
- `apps/api/src/common/crypto/audit-signer.service.ts` (integration seam)
- ADR-0005 (audit-chain canonicalization), ADR-0011 (KMS/rotation), ADR-0002 (non-custodial)
- `docs/COOP_ADOPTION.md` §5 (governance), `docs/spec/06_COOPERATIVE_GTM.md` (objection: "who signs?")
