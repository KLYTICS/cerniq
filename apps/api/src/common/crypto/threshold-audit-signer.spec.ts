import {
  SingleKeyThresholdSigner,
  hasQuorum,
  validateThresholdConfig,
  verifyThresholdCosignatures,
  type Cosignature,
  type ThresholdConfig,
  type VerifyEd25519,
} from './threshold-audit-signer';

const MESSAGE = new TextEncoder().encode('audit-root-hash');

const CFG: ThresholdConfig = {
  threshold: 2,
  cosigners: [
    { id: 'sanjuan', publicKeyB64u: 'pkA' },
    { id: 'ponce', publicKeyB64u: 'pkB' },
    { id: 'mayaguez', publicKeyB64u: 'pkC' },
  ],
};

// Fake verifier: a signature is valid iff it is exactly `sig-<publicKey>`.
const verify: VerifyEd25519 = (_msg, sig, pub) => sig === `sig-${pub}`;

function goodSig(cosignerId: string, pub: string): Cosignature {
  return { cosignerId, signatureB64u: `sig-${pub}` };
}

describe('threshold audit signing (ADR-0016 scaffold)', () => {
  describe('validateThresholdConfig', () => {
    it('accepts a well-formed M-of-N config', () => {
      expect(() => validateThresholdConfig(CFG)).not.toThrow();
    });
    it('rejects threshold < 1', () => {
      expect(() => validateThresholdConfig({ ...CFG, threshold: 0 })).toThrow(/threshold must be/);
    });
    it('rejects an empty cosigner set', () => {
      expect(() => validateThresholdConfig({ threshold: 1, cosigners: [] })).toThrow(/non-empty/);
    });
    it('rejects a threshold that can never be met (M > N)', () => {
      expect(() => validateThresholdConfig({ ...CFG, threshold: 4 })).toThrow(
        /exceeds cosigner count/,
      );
    });
    it('rejects duplicate cosigner ids', () => {
      expect(() =>
        validateThresholdConfig({
          threshold: 1,
          cosigners: [
            { id: 'x', publicKeyB64u: 'p1' },
            { id: 'x', publicKeyB64u: 'p2' },
          ],
        }),
      ).toThrow(/duplicate cosigner id/);
    });
    it('rejects an empty public key', () => {
      expect(() =>
        validateThresholdConfig({ threshold: 1, cosigners: [{ id: 'x', publicKeyB64u: '' }] }),
      ).toThrow(/empty public key/);
    });
  });

  describe('hasQuorum', () => {
    it('is true only at or above the threshold', () => {
      expect(hasQuorum(1, 2)).toBe(false);
      expect(hasQuorum(2, 2)).toBe(true);
      expect(hasQuorum(3, 2)).toBe(true);
    });
  });

  describe('verifyThresholdCosignatures', () => {
    it('meets quorum with M distinct valid cosignatures', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [goodSig('sanjuan', 'pkA'), goodSig('ponce', 'pkB')],
        CFG,
        verify,
      );
      expect(r.quorumMet).toBe(true);
      expect(r.validSigners).toEqual(['sanjuan', 'ponce']);
      expect(r.rejected).toEqual([]);
    });

    it('does NOT meet quorum below the threshold', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [goodSig('sanjuan', 'pkA')],
        CFG,
        verify,
      );
      expect(r.quorumMet).toBe(false);
      expect(r.validSigners).toEqual(['sanjuan']);
    });

    it('rejects an unknown cosigner and never counts it', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [goodSig('sanjuan', 'pkA'), { cosignerId: 'intruder', signatureB64u: 'sig-pkZ' }],
        CFG,
        verify,
      );
      expect(r.quorumMet).toBe(false);
      expect(r.rejected).toContainEqual({ cosignerId: 'intruder', reason: 'unknown-cosigner' });
    });

    it('counts a cosigner once even with a second (duplicate) signature', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [goodSig('sanjuan', 'pkA'), goodSig('sanjuan', 'pkA')],
        CFG,
        verify,
      );
      expect(r.validSigners).toEqual(['sanjuan']);
      expect(r.quorumMet).toBe(false); // one distinct signer < threshold 2
      expect(r.rejected).toContainEqual({ cosignerId: 'sanjuan', reason: 'duplicate' });
    });

    it('rejects an invalid signature', async () => {
      const r = await verifyThresholdCosignatures(
        MESSAGE,
        [goodSig('sanjuan', 'pkA'), { cosignerId: 'ponce', signatureB64u: 'forged' }],
        CFG,
        verify,
      );
      expect(r.validSigners).toEqual(['sanjuan']);
      expect(r.rejected).toContainEqual({ cosignerId: 'ponce', reason: 'invalid-signature' });
    });
  });

  describe('SingleKeyThresholdSigner (default — quorum of one)', () => {
    it('produces a single cosignature and reports mode single-key', async () => {
      const signer = new SingleKeyThresholdSigner('genesis', async () => 'sig-genesis');
      expect(signer.mode).toBe('single-key');
      const res = await signer.sign(MESSAGE);
      expect(res.quorum).toBe(1);
      expect(res.cosignatures).toEqual([{ cosignerId: 'genesis', signatureB64u: 'sig-genesis' }]);
    });
  });
});
