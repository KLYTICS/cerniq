import * as ed from '@noble/ed25519';
import { describe, it, expect, beforeAll } from 'vitest';

import { b64uEncode } from '../src/_internal/b64u';
import {
  buildRevocationSigningMessage,
  isRevoked,
  validateRevocationList,
  verifyRevocationList,
  type SignedRevocationList,
} from '../src/federation-revocation';

let priv: Uint8Array;
let pubB64u: string;
let wrongPubB64u: string;

async function sign(
  fields: Pick<SignedRevocationList, 'issuer' | 'kid' | 'issuedAt' | 'revoked'>,
): Promise<SignedRevocationList> {
  const msg = buildRevocationSigningMessage(fields);
  const sig = await ed.signAsync(msg, priv);
  return { ...fields, signatureB64u: b64uEncode(sig) };
}

const BASE = {
  issuer: 'https://sanjuan.coop.pr',
  kid: 'sj-2026',
  issuedAt: new Date().toISOString(),
  revoked: ['agt_bad1', 'agt_bad2'],
};

describe('federation revocation (ADR-0017 follow-on)', () => {
  beforeAll(async () => {
    priv = ed.utils.randomPrivateKey();
    pubB64u = b64uEncode(await ed.getPublicKeyAsync(priv));
    wrongPubB64u = b64uEncode(await ed.getPublicKeyAsync(ed.utils.randomPrivateKey()));
  });

  describe('buildRevocationSigningMessage', () => {
    it('is order-independent (revoked ids are sorted before signing)', () => {
      const a = buildRevocationSigningMessage({ ...BASE, revoked: ['b', 'a', 'c'] });
      const b = buildRevocationSigningMessage({ ...BASE, revoked: ['c', 'a', 'b'] });
      expect(a).toEqual(b);
    });
  });

  describe('verifyRevocationList', () => {
    it('accepts a correctly signed, fresh list', async () => {
      const list = await sign(BASE);
      expect(await verifyRevocationList(list, pubB64u)).toEqual({ valid: true, ageSeconds: 0 });
    });

    it('verifies regardless of revoked-id ordering (sorted canonical message)', async () => {
      const list = await sign({ ...BASE, revoked: ['agt_bad2', 'agt_bad1'] });
      const r = await verifyRevocationList({ ...list, revoked: ['agt_bad1', 'agt_bad2'] }, pubB64u);
      expect(r.valid).toBe(true);
    });

    it('rejects a list signed by a different key', async () => {
      const list = await sign(BASE);
      expect(await verifyRevocationList(list, wrongPubB64u)).toMatchObject({
        valid: false,
        reason: 'invalid-signature',
      });
    });

    it('rejects a tampered revoked set (signature no longer matches)', async () => {
      const list = await sign(BASE);
      const tampered = { ...list, revoked: [...list.revoked, 'agt_injected'] };
      expect(await verifyRevocationList(tampered, pubB64u)).toMatchObject({
        valid: false,
        reason: 'invalid-signature',
      });
    });

    it('fails closed on a stale list past maxAgeSeconds', async () => {
      const old = new Date(Date.now() - 3600_000).toISOString(); // 1h ago
      const list = await sign({ ...BASE, issuedAt: old });
      const r = await verifyRevocationList(list, pubB64u, { maxAgeSeconds: 600 });
      expect(r.valid).toBe(false);
      expect(r.reason).toBe('stale');
      expect(r.ageSeconds).toBeGreaterThanOrEqual(3600);
    });

    it('accepts a same list within the freshness window', async () => {
      const list = await sign(BASE);
      expect((await verifyRevocationList(list, pubB64u, { maxAgeSeconds: 600 })).valid).toBe(true);
    });

    it('rejects malformed shape without throwing', async () => {
      const list = await sign(BASE);
      expect(await verifyRevocationList({ ...list, issuer: '' }, pubB64u)).toEqual({
        valid: false,
        reason: 'malformed',
      });
      expect(await verifyRevocationList({ ...list, issuedAt: 'not-a-date' }, pubB64u)).toEqual({
        valid: false,
        reason: 'malformed',
      });
    });
  });

  describe('validateRevocationList', () => {
    it('rejects a revoked id containing a newline (message-ambiguity guard)', () => {
      expect(() =>
        validateRevocationList({ ...BASE, revoked: ['ok', 'ba\nd'], signatureB64u: 'x' }),
      ).toThrow(/must not contain newlines/);
    });
  });

  describe('isRevoked', () => {
    it('reports membership', () => {
      expect(isRevoked(BASE, 'agt_bad1')).toBe(true);
      expect(isRevoked(BASE, 'agt_good')).toBe(false);
    });
  });
});
