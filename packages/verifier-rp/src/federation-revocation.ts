// Cross-instance signed revocation propagation — SCAFFOLD (ADR-0017 follow-on).
//
// The one honest gap in Topology C: when a federation member revokes an agent
// on its own instance, peers verifying that agent's tokens must learn about it.
// This defines the primitive — a SIGNED revocation list a peer publishes and
// consumers verify against that peer's JWKS — so a revocation cannot be spoofed
// by another member and a consumer can decide freshness for itself.
//
// STATUS: pure, portable (edge-safe) scaffold. NOT wired into CerniqVerifier /
// RevocationCache. The producing side (an instance publishing its signed list)
// is operator work; this ships the verify + membership primitive consumers need.
//
// SIGNING MESSAGE is a domain-separated, deterministic string (not JSON) so the
// signer and every verifier agree byte-for-byte without a canonicalization
// dependency. The producing side MUST build the message with
// `buildRevocationSigningMessage` (or its byte-identical port) before signing.

import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2';

import { b64uDecode } from './_internal/b64u.js';

// @noble/ed25519 v2 needs sha512 wired once (idempotent with jwt.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(ed.etc as any).sha512Sync = (...m: Uint8Array[]): Uint8Array => sha512(ed.etc.concatBytes(...m));

const DOMAIN = 'cerniq-revocation-v1';

/** A revocation list published by one instance, signed by its audit/signing key. */
export interface SignedRevocationList {
  /** The publishing instance's issuer (must match a trusted federation peer). */
  issuer: string;
  /** Signing key id — must resolve in the publisher's JWKS. */
  kid: string;
  /** ISO-8601 timestamp the list was produced (drives freshness). */
  issuedAt: string;
  /** Revoked identifiers — agent ids and/or token jtis. */
  revoked: string[];
  /** Ed25519 detached signature (base64url) over `buildRevocationSigningMessage`. */
  signatureB64u: string;
}

export type RevocationVerifyReason = 'malformed' | 'invalid-signature' | 'stale';

export interface RevocationVerifyResult {
  valid: boolean;
  reason?: RevocationVerifyReason;
  /** Age of the list in seconds at evaluation time (when computable). */
  ageSeconds?: number;
}

export interface RevocationVerifyOptions {
  /** Reject a list older than this many seconds (fail closed on staleness). */
  maxAgeSeconds?: number;
  /** Injectable clock (ms epoch) for deterministic tests. Defaults to Date.now(). */
  now?: number;
}

/**
 * Deterministic, domain-separated signing message. Revoked ids are sorted so
 * ordering can never change the bytes. Newlines separate fields; ids are
 * length-prefix-free because they are joined under their own section after a
 * count line, avoiding any ambiguity from an id that contains a newline
 * (newlines are not permitted — see `validateRevocationList`).
 */
export function buildRevocationSigningMessage(
  list: Pick<SignedRevocationList, 'issuer' | 'kid' | 'issuedAt' | 'revoked'>,
): Uint8Array {
  const sorted = [...list.revoked].sort();
  const body = [
    DOMAIN,
    list.issuer,
    list.kid,
    list.issuedAt,
    String(sorted.length),
    ...sorted,
  ].join('\n');
  return new TextEncoder().encode(body);
}

/** Structural validation. Throws on any shape that could make the message ambiguous. */
export function validateRevocationList(list: SignedRevocationList): void {
  const strFields: (keyof SignedRevocationList)[] = ['issuer', 'kid', 'issuedAt', 'signatureB64u'];
  for (const f of strFields) {
    const v = list[f];
    if (typeof v !== 'string' || !v.trim())
      throw new Error(`revocation list "${f}" must be non-empty`);
  }
  if (!Array.isArray(list.revoked)) throw new Error('revocation list "revoked" must be an array');
  for (const id of list.revoked) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error('revocation list "revoked" entries must be non-empty strings');
    }
    if (id.includes('\n'))
      throw new Error('revocation list "revoked" ids must not contain newlines');
  }
  if (Number.isNaN(Date.parse(list.issuedAt))) {
    throw new Error(
      `revocation list "issuedAt" is not a valid ISO-8601 timestamp: ${list.issuedAt}`,
    );
  }
}

/**
 * Verify a signed revocation list against the publisher's Ed25519 public key
 * (base64url, 32-byte raw). Fails closed with a reason:
 *   - `malformed`          — bad shape / timestamp / key,
 *   - `stale`              — older than `maxAgeSeconds`,
 *   - `invalid-signature`  — signature does not verify over the canonical message.
 * Never throws; a consumer must treat a non-`valid` result as "cannot trust this
 * list" (and therefore fall back to fail-closed revocation behaviour).
 */
export async function verifyRevocationList(
  list: SignedRevocationList,
  publicKeyB64u: string,
  opts: RevocationVerifyOptions = {},
): Promise<RevocationVerifyResult> {
  try {
    validateRevocationList(list);
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  const now = opts.now ?? Date.now();
  const ageSeconds = Math.max(0, Math.floor((now - Date.parse(list.issuedAt)) / 1000));
  if (opts.maxAgeSeconds !== undefined && ageSeconds > opts.maxAgeSeconds) {
    return { valid: false, reason: 'stale', ageSeconds };
  }

  let ok = false;
  try {
    const pub = b64uDecode(publicKeyB64u);
    if (pub.length !== 32) return { valid: false, reason: 'malformed', ageSeconds };
    const sig = b64uDecode(list.signatureB64u);
    const message = buildRevocationSigningMessage(list);
    ok = await ed.verifyAsync(sig, message, pub);
  } catch {
    return { valid: false, reason: 'invalid-signature', ageSeconds };
  }
  return ok
    ? { valid: true, ageSeconds }
    : { valid: false, reason: 'invalid-signature', ageSeconds };
}

/**
 * Membership check. ONLY meaningful after `verifyRevocationList` returned
 * `valid: true` for this list — an unverified list must never gate a decision.
 */
export function isRevoked(list: Pick<SignedRevocationList, 'revoked'>, id: string): boolean {
  return list.revoked.includes(id);
}
