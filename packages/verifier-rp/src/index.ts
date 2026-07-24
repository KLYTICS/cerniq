// Public exports for @cerniq/verifier-rp.

export { CerniqVerifier } from './verifier.js';
export { JwksClient } from './jwks.js';
export { JwksMemoryCache } from './jwks-cache.js';
export { MemoryReplayCache } from './replay-cache.js';
export { RevocationCache } from './revocation-cache.js';
export { parseCompactJws, verifyEdDSA } from './jwt.js';
export type { ParsedJws } from './jwt.js';
export { normalizeClaims, remainingTtlSeconds } from './policy-claims.js';
export type { NormalizedPolicyClaims } from './policy-claims.js';
export { checkScopeAndSpend } from './scope-check.js';

// Federated cross-instance trust (Topology C, ADR-0017) — pure resolver,
// additive, not yet wired into CerniqVerifier.
export {
  validateTrustList,
  isIssuerTrusted,
  resolvePeer,
  trustedJwksUrls,
  loadFederationTrustList,
} from './federation.js';
export type {
  FederationPeer,
  FederationTrustList,
  PeerResolution,
  TokenOrigin,
} from './federation.js';

// Cross-instance signed revocation propagation (ADR-0017 follow-on) — pure,
// portable; not wired into CerniqVerifier/RevocationCache.
export {
  buildRevocationSigningMessage,
  validateRevocationList,
  verifyRevocationList,
  isRevoked,
} from './federation-revocation.js';
export type {
  SignedRevocationList,
  RevocationVerifyReason,
  RevocationVerifyResult,
  RevocationVerifyOptions,
} from './federation-revocation.js';

export {
  VerifyError,
  ConfigError,
  JwksFetchError,
  JwksParseError,
  AgentKeyLookupError,
  RevocationFetchError,
} from './errors.js';
export type { VerifyErrorCode } from './errors.js';

export { b64uEncode, b64uDecode } from './_internal/b64u.js';

export type {
  CerniqVerifierConfig,
  CerniqJwtClaims,
  CerniqJwtHeader,
  AgentStatusSnapshot,
  AgentStatusValue,
  DenialReason,
  GetAgentPublicKey,
  JwksDocument,
  JwksKey,
  Logger,
  ReplayCache,
  RevocationWebhookHandler,
  TrustBand,
  VerifyContext,
  VerifyOptions,
  VerifyOutcome,
  VerifyOutcomeFailure,
  VerifyOutcomeSuccess,
} from './types.js';
