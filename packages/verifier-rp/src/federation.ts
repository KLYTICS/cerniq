// Federated cross-instance trust — SCAFFOLD (Topology C, ADR-0017).
//
// STATUS: pure scaffold. This resolves, for a token minted by SOME CERNIQ
// instance, WHICH peer instance's JWKS should verify it — the trust decision a
// federation of self-hosted CERNIQ instances needs so members can honour each
// other's agent tokens. It is additive and NOT wired into `CerniqVerifier`;
// wiring is gated on ADR-0017 acceptance.
//
// PURITY: no I/O, no Node APIs — edge-runtime safe (this package must stay
// portable to workers/browsers per packages/CLAUDE.md). It decides *which*
// JWKS URL to trust for a given issuer/kid; the actual fetch + Ed25519 verify
// stays in `JwksClient` / `verifyEdDSA`, which the integration calls with the
// URL this resolver returns.

/** One peer CERNIQ instance the local instance is willing to trust. */
export interface FederationPeer {
  /** Stable identifier for the peer instance (e.g. 'coop-sanjuan'). */
  instanceId: string;
  /** The JWT `iss` this peer stamps on the tokens it mints. */
  issuer: string;
  /** HTTPS URL of the peer's signing JWKS (agent + audit keys). */
  jwksUrl: string;
  /**
   * Optional allow-list of `kid`s this peer may present. When set, a token
   * whose `kid` is absent from this list is NOT resolved (defence against a
   * peer rotating in an unexpected key). When omitted, any `kid` under the
   * matching issuer is accepted and pinning is left to the JWKS fetch.
   */
  kids?: string[];
  /** Default true. A disabled peer never resolves (soft off-switch). */
  enabled?: boolean;
}

/** The local instance's federation trust configuration. */
export interface FederationTrustList {
  /**
   * This instance's own issuer. Tokens with this issuer are local, never
   * resolved as a peer (prevents a self-referential trust loop).
   */
  self?: string;
  peers: FederationPeer[];
}

export interface PeerResolution {
  peer: FederationPeer;
  /** The JWKS URL to fetch the verifying key from. */
  jwksUrl: string;
}

/** Token coordinates needed to make a trust decision. */
export interface TokenOrigin {
  issuer: string;
  kid?: string;
}

const HTTPS = /^https:\/\//i;

/**
 * Validate a trust list. Throws on any ambiguity that could route a token to
 * the wrong verifier — a federation trust misconfig is a security event, not a
 * warning.
 */
export function validateTrustList(list: FederationTrustList): void {
  const ids = new Set<string>();
  const issuers = new Set<string>();
  for (const p of list.peers) {
    if (!p.instanceId || !p.instanceId.trim())
      throw new Error('every peer needs a non-empty instanceId');
    if (ids.has(p.instanceId)) throw new Error(`duplicate peer instanceId: ${p.instanceId}`);
    ids.add(p.instanceId);

    if (!p.issuer || !p.issuer.trim()) throw new Error(`peer ${p.instanceId} has an empty issuer`);
    if (issuers.has(p.issuer)) throw new Error(`two peers claim the same issuer: ${p.issuer}`);
    issuers.add(p.issuer);

    if (list.self && p.issuer === list.self) {
      throw new Error(`peer ${p.instanceId} reuses the local (self) issuer: ${p.issuer}`);
    }
    if (!HTTPS.test(p.jwksUrl)) {
      throw new Error(`peer ${p.instanceId} jwksUrl must be https, got ${p.jwksUrl}`);
    }
    if (p.kids && p.kids.some((k) => !k || !k.trim())) {
      throw new Error(`peer ${p.instanceId} has an empty kid in its allow-list`);
    }
  }
}

function isEnabled(peer: FederationPeer): boolean {
  return peer.enabled !== false;
}

/** Is `issuer` a trusted, enabled peer (and not the local instance)? */
export function isIssuerTrusted(list: FederationTrustList, issuer: string): boolean {
  if (list.self && issuer === list.self) return false;
  return list.peers.some((p) => p.issuer === issuer && isEnabled(p));
}

/**
 * Resolve which peer (and JWKS URL) should verify a token of the given origin,
 * or `null` if none is trusted.
 *
 * A resolution requires: an enabled peer whose issuer matches; the origin is
 * not the local `self` issuer; and, when the peer pins `kids`, the token's
 * `kid` is present (a token with no `kid` against a kid-pinned peer does not
 * resolve — fail closed).
 */
export function resolvePeer(list: FederationTrustList, origin: TokenOrigin): PeerResolution | null {
  if (list.self && origin.issuer === list.self) return null;
  const peer = list.peers.find((p) => p.issuer === origin.issuer && isEnabled(p));
  if (!peer) return null;
  if (peer.kids && peer.kids.length > 0) {
    if (!origin.kid || !peer.kids.includes(origin.kid)) return null;
  }
  return { peer, jwksUrl: peer.jwksUrl };
}

/**
 * The distinct JWKS URLs of all enabled peers — for warming a JWKS cache ahead
 * of first cross-instance verify.
 */
export function trustedJwksUrls(list: FederationTrustList): string[] {
  return [...new Set(list.peers.filter(isEnabled).map((p) => p.jwksUrl))];
}

/**
 * Parse and validate a federation trust list from an env var / config file
 * (JSON string) or an already-parsed object. Throws a single, clear error on
 * malformed JSON or an invalid list — Topology C must fail to start rather than
 * boot with a trust misconfiguration.
 *
 * Shape accepted: `{ "self"?: string, "peers": FederationPeer[] }`.
 *
 * @example
 *   loadFederationTrustList(process.env.CERNIQ_FEDERATION_TRUST ?? '{"peers":[]}')
 */
export function loadFederationTrustList(source: string | unknown): FederationTrustList {
  let parsed: unknown = source;
  if (typeof source === 'string') {
    try {
      parsed = JSON.parse(source);
    } catch (err) {
      throw new Error(
        `federation trust list is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('federation trust list must be an object with a "peers" array');
  }
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.peers)) {
    throw new Error('federation trust list is missing the "peers" array');
  }
  if (obj.self !== undefined && typeof obj.self !== 'string') {
    throw new Error('federation trust list "self" must be a string when present');
  }
  const list = parsed as FederationTrustList;
  validateTrustList(list); // throws on any structural ambiguity
  return list;
}
