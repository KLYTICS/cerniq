// Portable M-of-N threshold cosignature verification (ADR-0016).
//
// This is the AUDITOR-FACING half of threshold audit signing: it lets anyone
// holding the cosigner public keys verify — offline, with no CERNIQ service —
// that a quorum-sealed audit root carries at least M valid signatures from
// distinct, trusted cosigners. Without it, the threshold-signing feature
// (apps/api/src/common/crypto/threshold-audit-signer.ts) would be unverifiable
// by the very party it exists for (a regulator / co-op member).
//
// PARITY: the pure quorum functions below are a deliberate SECOND copy of the
// algorithm in apps/api. `tests/cross-package/threshold-verify-parity.spec.ts`
// wires both implementations against the same battery and asserts identical
// results, so drift becomes a build break (the same discipline as
// `chain.spec.ts` for canonicalization). Keep the two byte-compatible.
//
// PORTABILITY: no Node APIs — @noble only — so this runs in a browser, an edge
// worker, or a regulator's laptop.

import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2';

import { decodeBase64Url } from './canonical.js';

// @noble/ed25519 v2 needs sha512 wired once at module load (mirrors chain.ts).
// Idempotent if chain.ts also set it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(ed.etc as any).sha512Sync = (...m: Uint8Array[]): Uint8Array => sha512(ed.etc.concatBytes(...m));

/** One authorized cosigner in the audit-signing quorum. */
export interface Cosigner {
  /** Stable cosigner identifier (e.g. a co-op member slug or KMS key alias). */
  id: string;
  /** Ed25519 public key, base64url (raw 32-byte key). */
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

/** Injected Ed25519 verify primitive (for the pure, portable path). */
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
 * the quorum. Byte-compatible with the API-side validator.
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
 * Verify a set of cosignatures over `message` against the threshold config
 * using an injected verify primitive. Behaviour is identical to the API-side
 * `verifyThresholdCosignatures` (asserted by the cross-package parity test).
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

/**
 * The Ed25519 verify used by the offline convenience below. Verifies a
 * base64url detached signature over `message` with a base64url raw public key.
 * Returns false (never throws) on malformed inputs so one bad cosignature can
 * never abort quorum evaluation.
 */
export const nobleVerify: VerifyEd25519 = async (message, signatureB64u, publicKeyB64u) => {
  try {
    const sig = decodeBase64Url(signatureB64u);
    const pub = decodeBase64Url(publicKeyB64u);
    return await ed.verifyAsync(sig, message, pub);
  } catch {
    return false;
  }
};

/**
 * Offline quorum verification for a regulator / co-op member: verify that a
 * quorum-sealed audit root carries >= M valid Ed25519 cosignatures from
 * distinct trusted cosigners, using @noble directly (no injected primitive,
 * no network). This is the function an auditor calls.
 */
export function verifyThresholdRoot(
  message: Uint8Array,
  cosignatures: readonly Cosignature[],
  cfg: ThresholdConfig,
): Promise<ThresholdVerifyResult> {
  return verifyThresholdCosignatures(message, cosignatures, cfg, nobleVerify);
}
