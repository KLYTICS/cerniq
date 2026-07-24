// Cross-package parity gate for M-of-N threshold cosignature verification.
//
// `verifyThresholdCosignatures` is deliberately implemented TWICE — once in the
// API signer (apps/api) and once in the portable auditor tool
// (@cerniq/audit-verifier) — because the two run in different worlds (NestJS
// origin vs. edge/browser regulator laptop). A regulator's OFFLINE verdict must
// be byte-for-byte the same as the platform's. This test wires both against the
// same battery with the same injected verify and asserts identical results, so
// any drift is a build break (same discipline as denial-reason / audit-chain
// parity specs).

import { describe, expect, it } from 'vitest';

import {
  verifyThresholdCosignatures as apiVerify,
  validateThresholdConfig as apiValidate,
  type Cosignature as ApiCosignature,
  type ThresholdConfig as ApiThresholdConfig,
  type VerifyEd25519 as ApiVerifyEd25519,
} from '../../apps/api/src/common/crypto/threshold-audit-signer';
import {
  verifyThresholdCosignatures as avVerify,
  validateThresholdConfig as avValidate,
} from '../../packages/audit-verifier/src/threshold';

const MESSAGE = new TextEncoder().encode('audit-root-hash');

// Deterministic fake: valid iff signature === `sig-<publicKey>`. Both impls
// receive the identical primitive so any behavioural difference is theirs.
const verify: ApiVerifyEd25519 = (_m, sig, pub) => sig === `sig-${pub}`;

const CFG: ApiThresholdConfig = {
  threshold: 2,
  cosigners: [
    { id: 'a', publicKeyB64u: 'pkA' },
    { id: 'b', publicKeyB64u: 'pkB' },
    { id: 'c', publicKeyB64u: 'pkC' },
  ],
};

const g = (id: string, pub: string): ApiCosignature => ({
  cosignerId: id,
  signatureB64u: `sig-${pub}`,
});

const BATTERY: { name: string; sigs: ApiCosignature[] }[] = [
  { name: 'empty', sigs: [] },
  { name: 'quorum met (a,b)', sigs: [g('a', 'pkA'), g('b', 'pkB')] },
  { name: 'quorum exceeded (a,b,c)', sigs: [g('a', 'pkA'), g('b', 'pkB'), g('c', 'pkC')] },
  { name: 'below quorum (a)', sigs: [g('a', 'pkA')] },
  { name: 'duplicate signer', sigs: [g('a', 'pkA'), g('a', 'pkA'), g('b', 'pkB')] },
  {
    name: 'unknown cosigner',
    sigs: [g('a', 'pkA'), { cosignerId: 'z', signatureB64u: 'sig-pkA' }],
  },
  {
    name: 'invalid signature',
    sigs: [g('a', 'pkA'), { cosignerId: 'b', signatureB64u: 'forged' }],
  },
  {
    name: 'mixed rejections + quorum still met',
    sigs: [
      g('a', 'pkA'),
      { cosignerId: 'b', signatureB64u: 'forged' },
      g('b', 'pkB'),
      g('c', 'pkC'),
    ],
  },
];

describe('threshold verify parity — apps/api ↔ @cerniq/audit-verifier', () => {
  for (const { name, sigs } of BATTERY) {
    it(`agrees on: ${name}`, async () => {
      const api = await apiVerify(MESSAGE, sigs, CFG, verify);
      const av = await avVerify(MESSAGE, sigs, CFG, verify);
      expect(av).toEqual(api);
    });
  }

  it('config validation agrees (both accept a valid config)', () => {
    expect(() => apiValidate(CFG)).not.toThrow();
    expect(() => avValidate(CFG)).not.toThrow();
  });

  for (const bad of [
    { threshold: 0, cosigners: CFG.cosigners },
    { threshold: 9, cosigners: CFG.cosigners },
    { threshold: 1, cosigners: [] },
    { threshold: 1, cosigners: [{ id: 'x', publicKeyB64u: '' }] },
  ] as ApiThresholdConfig[]) {
    it(`config validation agrees on rejecting threshold=${bad.threshold}/N=${bad.cosigners.length}`, () => {
      let apiErr = '';
      let avErr = '';
      try {
        apiValidate(bad);
      } catch (e) {
        apiErr = (e as Error).message;
      }
      try {
        avValidate(bad);
      } catch (e) {
        avErr = (e as Error).message;
      }
      expect(apiErr).not.toBe('');
      expect(avErr).toBe(apiErr); // identical rejection message
    });
  }
});
