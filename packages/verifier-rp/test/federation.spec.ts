import { describe, it, expect } from 'vitest';

import {
  isIssuerTrusted,
  loadFederationTrustList,
  resolvePeer,
  trustedJwksUrls,
  validateTrustList,
  type FederationTrustList,
} from '../src/federation';

const LIST: FederationTrustList = {
  self: 'https://cerniq.local',
  peers: [
    {
      instanceId: 'coop-sanjuan',
      issuer: 'https://sanjuan.coop.pr',
      jwksUrl: 'https://sanjuan.coop.pr/.well-known/audit-signing-key',
      kids: ['sj-2026'],
    },
    {
      instanceId: 'coop-ponce',
      issuer: 'https://ponce.coop.pr',
      jwksUrl: 'https://ponce.coop.pr/.well-known/audit-signing-key',
    },
    {
      instanceId: 'coop-mayaguez',
      issuer: 'https://mayaguez.coop.pr',
      jwksUrl: 'https://mayaguez.coop.pr/.well-known/audit-signing-key',
      enabled: false,
    },
  ],
};

describe('federation trust list (ADR-0017 scaffold)', () => {
  describe('validateTrustList', () => {
    it('accepts a well-formed list', () => {
      expect(() => validateTrustList(LIST)).not.toThrow();
    });
    it('rejects duplicate instanceIds', () => {
      expect(() =>
        validateTrustList({
          peers: [
            { instanceId: 'x', issuer: 'https://a', jwksUrl: 'https://a/jwks' },
            { instanceId: 'x', issuer: 'https://b', jwksUrl: 'https://b/jwks' },
          ],
        }),
      ).toThrow(/duplicate peer instanceId/);
    });
    it('rejects two peers with the same issuer', () => {
      expect(() =>
        validateTrustList({
          peers: [
            { instanceId: 'a', issuer: 'https://same', jwksUrl: 'https://a/jwks' },
            { instanceId: 'b', issuer: 'https://same', jwksUrl: 'https://b/jwks' },
          ],
        }),
      ).toThrow(/same issuer/);
    });
    it('rejects a peer that reuses the self issuer', () => {
      expect(() =>
        validateTrustList({
          self: 'https://me',
          peers: [{ instanceId: 'a', issuer: 'https://me', jwksUrl: 'https://a/jwks' }],
        }),
      ).toThrow(/reuses the local \(self\) issuer/);
    });
    it('rejects a non-https jwksUrl', () => {
      expect(() =>
        validateTrustList({
          peers: [{ instanceId: 'a', issuer: 'https://a', jwksUrl: 'http://a/jwks' }],
        }),
      ).toThrow(/must be https/);
    });
  });

  describe('isIssuerTrusted', () => {
    it('trusts an enabled peer issuer', () => {
      expect(isIssuerTrusted(LIST, 'https://sanjuan.coop.pr')).toBe(true);
    });
    it('does not trust the local self issuer', () => {
      expect(isIssuerTrusted(LIST, 'https://cerniq.local')).toBe(false);
    });
    it('does not trust a disabled peer', () => {
      expect(isIssuerTrusted(LIST, 'https://mayaguez.coop.pr')).toBe(false);
    });
    it('does not trust an unknown issuer', () => {
      expect(isIssuerTrusted(LIST, 'https://evil.example')).toBe(false);
    });
  });

  describe('resolvePeer', () => {
    it('resolves an enabled peer with a matching pinned kid', () => {
      const r = resolvePeer(LIST, { issuer: 'https://sanjuan.coop.pr', kid: 'sj-2026' });
      expect(r?.peer.instanceId).toBe('coop-sanjuan');
      expect(r?.jwksUrl).toBe('https://sanjuan.coop.pr/.well-known/audit-signing-key');
    });
    it('fails closed when a kid-pinned peer is presented an unpinned/absent kid', () => {
      expect(resolvePeer(LIST, { issuer: 'https://sanjuan.coop.pr', kid: 'other' })).toBeNull();
      expect(resolvePeer(LIST, { issuer: 'https://sanjuan.coop.pr' })).toBeNull();
    });
    it('resolves a peer with no kid pin regardless of kid', () => {
      expect(
        resolvePeer(LIST, { issuer: 'https://ponce.coop.pr', kid: 'anything' })?.peer.instanceId,
      ).toBe('coop-ponce');
      expect(resolvePeer(LIST, { issuer: 'https://ponce.coop.pr' })?.peer.instanceId).toBe(
        'coop-ponce',
      );
    });
    it('never resolves the local self issuer or a disabled/unknown peer', () => {
      expect(resolvePeer(LIST, { issuer: 'https://cerniq.local' })).toBeNull();
      expect(resolvePeer(LIST, { issuer: 'https://mayaguez.coop.pr' })).toBeNull();
      expect(resolvePeer(LIST, { issuer: 'https://evil.example' })).toBeNull();
    });
  });

  describe('trustedJwksUrls', () => {
    it('lists distinct enabled-peer JWKS URLs (excludes disabled)', () => {
      expect(trustedJwksUrls(LIST).sort()).toEqual([
        'https://ponce.coop.pr/.well-known/audit-signing-key',
        'https://sanjuan.coop.pr/.well-known/audit-signing-key',
      ]);
    });
  });

  describe('loadFederationTrustList', () => {
    it('parses + validates a JSON string', () => {
      const json = JSON.stringify({
        self: 'https://me',
        peers: [{ instanceId: 'a', issuer: 'https://a', jwksUrl: 'https://a/jwks' }],
      });
      const list = loadFederationTrustList(json);
      expect(list.peers).toHaveLength(1);
      expect(isIssuerTrusted(list, 'https://a')).toBe(true);
    });

    it('accepts an already-parsed object', () => {
      const list = loadFederationTrustList({
        peers: [{ instanceId: 'a', issuer: 'https://a', jwksUrl: 'https://a/jwks' }],
      });
      expect(list.peers).toHaveLength(1);
    });

    it('throws on invalid JSON', () => {
      expect(() => loadFederationTrustList('{not json')).toThrow(/not valid JSON/);
    });

    it('throws when "peers" is missing', () => {
      expect(() => loadFederationTrustList('{}')).toThrow(/missing the "peers" array/);
    });

    it('throws when the top level is not an object', () => {
      expect(() => loadFederationTrustList('[]')).toThrow(/must be an object/);
    });

    it('propagates trust-list validation errors (e.g. non-https)', () => {
      const json = JSON.stringify({
        peers: [{ instanceId: 'a', issuer: 'https://a', jwksUrl: 'http://a/jwks' }],
      });
      expect(() => loadFederationTrustList(json)).toThrow(/must be https/);
    });
  });
});
