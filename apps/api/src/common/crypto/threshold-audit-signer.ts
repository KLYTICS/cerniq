// Threshold (M-of-N) audit signing — SCAFFOLD (OD-027, ADR-0016).
//
// STATUS: pure scaffold. This file defines the contract and the security-
// critical *verification* logic for M-of-N co-signed audit roots. It is NOT
// wired into `AuditSignerService` or the live audit path — a cooperative that
// requires "no single party can sign the shared ledger" turns it on behind
// `CERNIQ_AUDIT_THRESHOLD_ENABLED` after the key ceremony (see ADR-0016). Until
// then the audit chain keeps its single-key signer unchanged.
//
// WHY CO-SIGNATURES, NOT FROST
//   Ed25519 is not natively threshold-aggregatable. Rather than pull in an
//   exotic threshold-crypto library (CLAUDE.md: one curve, existing audited
//   utilities, no casual new crypto deps), the default scheme is **M-of-N
//   detached co-signatures** over the *same* canonical audit-root message:
//   each authorized cosigner produces a standard Ed25519 signature, and a
//   verifier accepts the root iff at least M DISTINCT, TRUSTED cosigners
//   produced a valid signature. Every signature verifies with the existing
//   Ed25519 utility. FROST (true threshold Ed25519 → one combined signature)
//   is a documented alternative in ADR-0016 §Alternatives, gated on a
//   dependency decision.
//
// PURITY: framework-free, no I/O. The Ed25519 verify primitive is INJECTED as
// `VerifyEd25519` so this module stays portable (worker/edge/test) and the
// integration supplies the real audited verifier. Collecting cosignatures from
// the cosigner network is the operator's integration concern (ADR-0016 §5).

/** One authorized cosigner in the audit-signing quorum. */
export interface Cosigner {
  /** Stable cosigner identifier, e.g. a co-op member slug or KMS key alias. */
  id: string;
  /** Ed25519 public key, base64url (raw 32-byte key, no PEM). */
  publicKeyB64u: string;
}

/** The quorum policy: M-of-N over an authorized cosigner set. */
export interface ThresholdConfig {
  /** M — minimum number of DISTINCT valid cosignatures required. */
  threshold: number;
  /** N — the authorized cosigner set. */
  cosigners: Cosigner[];
}

/** A single cosigner's detached Ed25519 signature over the audit-root message. */
export interface Cosignature {
  cosignerId: string;
  /** Ed25519 detached signature, base64url. */
  signatureB64u: string;
}

/** Injected Ed25519 verify primitive (supplied by the integration). */
export type VerifyEd25519 = (
  message: Uint8Array,
  signatureB64u: string,
  publicKeyB64u: string,
) => Promise<boolean> | boolean;

export type CosignatureRejection = {
  cosignerId: string;
  reason: 'unknown-cosigner' | 'duplicate' | 'invalid-signature';
};

export interface ThresholdVerifyResult {
  /** True iff `validSigners.length >= threshold`. */
  quorumMet: boolean;
  threshold: number;
  /** Distinct cosigner ids that produced a valid signature. */
  validSigners: string[];
  /** Everything that did not count toward quorum, with a reason. */
  rejected: CosignatureRejection[];
}

/**
 * Validate a threshold config. Throws on any policy that could silently weaken
 * the quorum (CLAUDE.md: no silent failures in the audit/crypto path).
 */
export function validateThresholdConfig(cfg: ThresholdConfig): void {
  if (!Number.isInteger(cfg.threshold) || cfg.threshold < 1) {
    throw new Error(`threshold must be an integer >= 1, got ${cfg.threshold}`);
  }
  if (cfg.cosigners.length === 0) {
    throw new Error('cosigner set must be non-empty');
  }
  if (cfg.threshold > cfg.cosigners.length) {
    throw new Error(
      `threshold ${cfg.threshold} exceeds cosigner count ${cfg.cosigners.length} — quorum can never be met`,
    );
  }
  const ids = new Set<string>();
  for (const c of cfg.cosigners) {
    if (!c.id || !c.id.trim()) throw new Error('every cosigner needs a non-empty id');
    if (ids.has(c.id)) throw new Error(`duplicate cosigner id: ${c.id}`);
    ids.add(c.id);
    if (!c.publicKeyB64u || !c.publicKeyB64u.trim()) {
      throw new Error(`cosigner ${c.id} has an empty public key`);
    }
  }
}

/** Pure quorum predicate. */
export function hasQuorum(distinctValidCount: number, threshold: number): boolean {
  return distinctValidCount >= threshold;
}

/**
 * Verify a set of cosignatures over `message` against the threshold config.
 *
 * Rules (each enforced so a weakened quorum is impossible to miss):
 *   - a cosignature whose `cosignerId` is not in the authorized set is rejected
 *     (`unknown-cosigner`) and never counts;
 *   - a second cosignature from an id already counted is rejected (`duplicate`)
 *     — one vote per cosigner, even with a different signature blob;
 *   - a cosignature that fails Ed25519 verification is rejected
 *     (`invalid-signature`);
 *   - quorum is met iff the number of DISTINCT valid signers is >= threshold.
 *
 * Deterministic: cosignatures are processed in input order; the result's
 * `validSigners` preserves first-seen order.
 */
export async function verifyThresholdCosignatures(
  message: Uint8Array,
  cosignatures: readonly Cosignature[],
  cfg: ThresholdConfig,
  verify: VerifyEd25519,
): Promise<ThresholdVerifyResult> {
  validateThresholdConfig(cfg);
  const byId = new Map(cfg.cosigners.map((c) => [c.id, c]));
  const counted = new Set<string>();
  const validSigners: string[] = [];
  const rejected: CosignatureRejection[] = [];

  for (const sig of cosignatures) {
    const cosigner = byId.get(sig.cosignerId);
    if (!cosigner) {
      rejected.push({ cosignerId: sig.cosignerId, reason: 'unknown-cosigner' });
      continue;
    }
    if (counted.has(sig.cosignerId)) {
      rejected.push({ cosignerId: sig.cosignerId, reason: 'duplicate' });
      continue;
    }
    const ok = await verify(message, sig.signatureB64u, cosigner.publicKeyB64u);
    if (!ok) {
      rejected.push({ cosignerId: sig.cosignerId, reason: 'invalid-signature' });
      continue;
    }
    counted.add(sig.cosignerId);
    validSigners.push(sig.cosignerId);
  }

  return {
    quorumMet: hasQuorum(validSigners.length, cfg.threshold),
    threshold: cfg.threshold,
    validSigners,
    rejected,
  };
}

// ── Producing side (integration seam) ──────────────────────────────────────
//
// The interface an `AuditSignerService` would depend on once OD-027 lands. The
// single-key default keeps today's behavior (quorum of 1) so the seam can be
// introduced with zero behavior change; a real threshold signer orchestrates
// the cosigner network (ADR-0016 §5) and returns the collected cosignatures.

export interface ThresholdSignResult {
  /** The canonical audit-root message that was signed. */
  message: Uint8Array;
  /** Collected cosignatures (>= threshold when `quorumMet`). */
  cosignatures: Cosignature[];
  /** Effective quorum achieved. */
  quorum: number;
}

export interface ThresholdAuditSigner {
  readonly mode: 'single-key' | 'threshold';
  /** Sign an audit-root message, returning the cosignature bundle. */
  sign(message: Uint8Array): Promise<ThresholdSignResult>;
}

/**
 * Default signer: a quorum of one. Delegates to a single injected Ed25519 sign
 * function under a single cosigner id. This is the current audit-chain posture
 * expressed through the threshold contract — introducing the seam changes
 * nothing until a real threshold config is supplied.
 */
export class SingleKeyThresholdSigner implements ThresholdAuditSigner {
  readonly mode = 'single-key' as const;

  constructor(
    private readonly cosignerId: string,
    private readonly signOne: (message: Uint8Array) => Promise<string> | string,
  ) {}

  async sign(message: Uint8Array): Promise<ThresholdSignResult> {
    const signatureB64u = await this.signOne(message);
    return {
      message,
      cosignatures: [{ cosignerId: this.cosignerId, signatureB64u }],
      quorum: 1,
    };
  }
}
