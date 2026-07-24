import * as ed from '@noble/ed25519';
import { describe, it, expect, beforeAll } from 'vitest';

import { encodeBase64Url } from './canonical.js';
import {
  hasQuorum,
  validateThresholdConfig,
  verifyThresholdCosignatures,
  verifyThresholdRoot,
  type Cosignature,
  type ThresholdConfig,
  type VerifyEd25519,
} from './threshold.js';

const MESSAGE = new TextEncoder().encode('audit-root-hash');
const fakeVerify: VerifyEd25519 = (_m, sig, pub) => sig === `sig-${pub}`;

describe('audit-verifier threshold (ADR-0016, auditor-facing)', () => {
  describe('validateThresholdConfig', () => {
    const cfg: ThresholdConfig = {
      threshold: 2,
      cosigners: [
        { id: 'a', publicKeyB64u: 'pkA' },
        { id: 'b', publicKeyB64u: 'pkB' },
      ],
    };
    it('accepts a well-formed config', () => {
      expect(() => validateThresholdConfig(cfg)).not.toThrow();
    });
    it('rejects M > N', () => {
      expect(() => validateThresholdConfig({ ...cfg, threshold: 3 })).toThrow(
        /exceeds cosigner count/,
      );
    });
    it('rejects threshold < 1 and empty sets', () => {
      expect(() => validateThresholdConfig({ ...cfg, threshold: 0 })).toThrow(/threshold must be/);
      expect(() => validateThresholdConfig({ threshold: 1, cosigners: [] })).toThrow(/non-empty/);
    });
  });

  describe('hasQuorum', () => {
    it('is true at or above the threshold', () => {
      expect(hasQuorum(1, 2)).toBe(false);
      expect(hasQuorum(2, 2)).toBe(true);
    });
  });

  describe('verifyThresholdCosignatures (injected verify)', () => {
    const cfg: ThresholdConfig = {
      threshold: 2,
      cosigners: [
        { id: 'a', publicKeyB64u: 'pkA' },
        { id: 'b', publicKeyB64u: 'pkB' },
        { id: 'c', publicKeyB64u: 'pkC' },
      ],
    };
    it('meets quorum with M distinct valid cosignatures', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [
          { cosignerId: 'a', signatureB64u: 'sig-pkA' },
          { cosignerId: 'b', signatureB64u: 'sig-pkB' },
        ],
        cfg,
        fakeVerify,
      );
      expect(r.quorumMet).toBe(true);
      expect(r.validSigners).toEqual(['a', 'b']);
    });
    it('rejects unknown/duplicate/invalid without weakening quorum', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [
          { cosignerId: 'a', signatureB64u: 'sig-pkA' },
          { cosignerId: 'a', signatureB64u: 'sig-pkA' }, // duplicate
          { cosignerId: 'z', signatureB64u: 'sig-pkA' }, // unknown
          { cosignerId: 'b', signatureB64u: 'forged' }, // invalid
        ],
        cfg,
        fakeVerify,
      );
      expect(r.validSigners).toEqual(['a']);
      expect(r.quorumMet).toBe(false);
      expect(r.rejected.map((x) => x.reason).sort()).toEqual([
        'duplicate',
        'invalid-signature',
        'unknown-cosigner',
      ]);
    });
  });

  describe('verifyThresholdRoot (real Ed25519, offline)', () => {
    interface Keypair {
      priv: Uint8Array;
      pubB64u: string;
    }
    const kp: Record<'sanjuan' | 'ponce' | 'mayaguez', Keypair> = {
      sanjuan: { priv: new Uint8Array(), pubB64u: '' },
      ponce: { priv: new Uint8Array(), pubB64u: '' },
      mayaguez: { priv: new Uint8Array(), pubB64u: '' },
    };

    beforeAll(async () => {
      for (const id of ['sanjuan', 'ponce', 'mayaguez'] as const) {
        const sk = ed.utils.randomPrivateKey();
        kp[id] = { priv: sk, pubB64u: encodeBase64Url(await ed.getPublicKeyAsync(sk)) };
      }
    });

    async function cosign(id: 'sanjuan' | 'ponce' | 'mayaguez'): Promise<Cosignature> {
      return {
        cosignerId: id,
        signatureB64u: encodeBase64Url(await ed.signAsync(MESSAGE, kp[id].priv)),
      };
    }

    function cfg(threshold: number): ThresholdConfig {
      return {
        threshold,
        cosigners: [
          { id: 'sanjuan', publicKeyB64u: kp.sanjuan.pubB64u },
          { id: 'ponce', publicKeyB64u: kp.ponce.pubB64u },
          { id: 'mayaguez', publicKeyB64u: kp.mayaguez.pubB64u },
        ],
      };
    }

    it('a regulator verifies a 2-of-3 quorum-sealed root offline', async () => {
      const r = await verifyThresholdRoot(
        MESSAGE,
        [await cosign('sanjuan'), await cosign('ponce')],
        cfg(2),
      );
      expect(r.quorumMet).toBe(true);
      expect(r.validSigners.sort()).toEqual(['ponce', 'sanjuan']);
    });

    it('one real signature does not meet a 2-of-3 quorum', async () => {
      const r = await verifyThresholdRoot(MESSAGE, [await cosign('sanjuan')], cfg(2));
      expect(r.quorumMet).toBe(false);
    });

    it('rejects a cosignature over a DIFFERENT message (tamper-evidence)', async () => {
      const other = new TextEncoder().encode('tampered-root');
      const badSig: Cosignature = {
        cosignerId: 'ponce',
        signatureB64u: encodeBase64Url(await ed.signAsync(other, kp.ponce.priv)),
      };
      const r = await verifyThresholdRoot(MESSAGE, [await cosign('sanjuan'), badSig], cfg(2));
      expect(r.validSigners).toEqual(['sanjuan']);
      expect(r.quorumMet).toBe(false);
      expect(r.rejected).toContainEqual({ cosignerId: 'ponce', reason: 'invalid-signature' });
    });

    it('malformed base64 signature is rejected, never throws', async () => {
      const r = await verifyThresholdRoot(
        MESSAGE,
        [await cosign('sanjuan'), { cosignerId: 'ponce', signatureB64u: '!!!not-b64!!!' }],
        cfg(2),
      );
      expect(r.rejected).toContainEqual({ cosignerId: 'ponce', reason: 'invalid-signature' });
    });
  });
});
