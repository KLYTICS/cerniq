// Cooperative pooled billing — pure economics on top of `PLANS`.
//
// Source of truth for the co-op offering: ADR-0015
// (`docs/decisions/0015-cooperative-tenancy-and-pooled-billing.md`) and the
// co-op GTM doctrine (`docs/spec/06_COOPERATIVE_GTM.md`). Operator gates are
// tracked as OD-025 / OD-026 / OD-027 in `OPERATOR_DECISIONS.md`.
//
// WHAT THIS IS
//   A cooperative is one CERNIQ deployment shared by many *member* principals
//   (multi-tenant isolation by `principalId` is unchanged — see root CLAUDE.md
//   invariant 5). The co-op buys a paid base tier per member *seat* and POOLS
//   the per-member verify quota into one shared bucket. A member who
//   under-uses their share silently subsidises a member who spikes, so the
//   co-op only pays metered overage once the *aggregate* pool is exhausted —
//   never per-member while another member's quota sits idle.
//
// WHY IT IS PURE + ADDITIVE
//   - No new `PlanTier` enum value. A COOP/FEDERATION Prisma enum + Stripe
//     wiring is a schema migration gated on operator go-ahead (OD-025). Until
//     then a co-op is modelled as N seats of a metered tier (DEVELOPER/GROWTH)
//     whose economics this file computes for quotes, dashboards, and pitches.
//   - No verify hot-path wiring. Nothing here touches `/v1/verify`,
//     `UsageGuardService`, or denial precedence. These are quote/report math.
//   - Pure constants + functions. No NestJS, no DI, no I/O — importable from
//     the dashboard, CLI, a sales quote script, or a test, exactly like
//     `plans.ts`.
//
// UNITS (inherited from `plans.ts`, do not drift)
//   - `monthlyPriceCents`  : USD cents (10⁻² USD).
//   - `overagePerCallE4`   : ten-thousandths of a dollar (10⁻⁴ USD); `8` =
//                            $0.0008/verify. Convert with `overageToCents`.
//   All money returned by this module is in USD **cents** (may be fractional —
//   sub-cent overage rates are real; Stripe reconciles via metered quantity).
//   Use `roundCents` only for display.

import type { PlanTier } from '@prisma/client';
import { getPlan, overageToCents, type PlanDefinition } from './plans';

/**
 * Tiers a cooperative may pool on. FREE is a lifetime trial (not a
 * subscription) and ENTERPRISE is custom-invoiced with no public metered
 * rate — neither can seed a pooled meter, so the co-op base is restricted to
 * the two publicly-metered tiers.
 */
export const COOP_BASE_TIERS = Object.freeze<readonly PlanTier[]>(['DEVELOPER', 'GROWTH']);

/** Narrowing guard: is `tier` a valid cooperative base tier? */
export function isCoopBaseTier(tier: PlanTier): boolean {
  return COOP_BASE_TIERS.includes(tier);
}

/** Round a (possibly fractional) cent amount to 2 dp for display only. */
export function roundCents(cents: number): number {
  return Math.round(cents * 100) / 100;
}

/**
 * Aggregate verify quota available to the whole cooperative for the month:
 * the base tier's per-seat quota multiplied by the seat (member) count.
 *
 * `Number.POSITIVE_INFINITY` propagates (an unlimited base tier pools to an
 * unlimited pool), so this is safe for any tier even though co-ops only pool
 * metered tiers in practice.
 */
export function pooledQuota(tier: PlanTier, memberCount: number): number {
  assertPositiveIntMembers(memberCount);
  return getPlan(tier).monthlyVerifyQuota * memberCount;
}

export interface CoopOverage {
  /** Aggregate quota available to the pool this month. */
  pooledQuota: number;
  /** Verifies consumed above the pooled quota (0 when within pool). */
  overageVerifies: number;
  /**
   * Metered overage cost in USD cents for the whole co-op, or `null` when the
   * base tier is a hard-stop tier (no metered overage — mirrors
   * `isVerifyCallAllowed`'s `PLAN_LIMIT_EXCEEDED` semantics). Metered tiers
   * always return a number (0 when within pool).
   */
  overageCents: number | null;
}

/**
 * Compute the cooperative's aggregate metered overage from total verifies
 * consumed across all member principals in the billing month.
 */
export function poolOverage(
  tier: PlanTier,
  totalVerifies: number,
  memberCount: number,
): CoopOverage {
  assertNonNegative(totalVerifies, 'totalVerifies');
  const plan = getPlan(tier);
  const quota = pooledQuota(tier, memberCount);
  const overageVerifies = Math.max(0, totalVerifies - quota);

  if (plan.overagePerCallE4 == null) {
    // Hard-stop tier: no metered overage rate. Report the excess but signal
    // "no metered price" with a null cost, exactly like the plan gate does.
    return { pooledQuota: quota, overageVerifies, overageCents: null };
  }
  const overageCents = overageVerifies * overageToCents(plan.overagePerCallE4);
  return { pooledQuota: quota, overageVerifies, overageCents };
}

/**
 * Split an aggregate overage bill across members in proportion to each
 * member's share of TOTAL verifies. Deterministic and conservation-safe: the
 * returned per-member cents sum exactly to `overageCents` (largest-remainder
 * apportionment absorbs rounding into the biggest consumer).
 *
 * Proportional-to-total is the documented default (ADR-0015 §4). A
 * fair-share-excess variant (only members above the pool's per-capita line
 * pay) is described in the ADR for operators who want usage discipline; it is
 * a policy knob, not the default, so it is intentionally not encoded here.
 */
export function splitOverage(overageCents: number, memberVerifies: readonly number[]): number[] {
  assertNonNegative(overageCents, 'overageCents');
  const n = memberVerifies.length;
  if (n === 0) return [];
  const total = memberVerifies.reduce((a, b) => a + b, 0);
  if (total === 0 || overageCents === 0) return new Array<number>(n).fill(0);

  // Work in integer "milli-cents" to apportion without float drift, then
  // convert back. overageCents may be fractional, so scale by 1000.
  const scaled = Math.round(overageCents * 1000);
  const raw = memberVerifies.map((v) => (v / total) * scaled);
  const floored = raw.map((x) => Math.floor(x));
  let remainder = scaled - floored.reduce((a, b) => a + b, 0);

  // Distribute the leftover units to the largest fractional parts first.
  const order = raw.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && remainder > 0; k++, remainder--) {
    floored[order[k].i] += 1;
  }
  return floored.map((mc) => mc / 1000);
}

export interface CoopQuoteInput {
  /** Base tier every seat subscribes to. Must be a metered tier. */
  tier: PlanTier;
  /** Verifies consumed by each member principal this month (one entry each). */
  memberVerifies: readonly number[];
  /**
   * Optional co-op administration dues added per member per month, in USD
   * cents (covers the co-op's own ops overhead, e.g. running the shared
   * deployment). Default 0.
   */
  duesPerMemberCents?: number;
}

export interface CoopQuote {
  tier: PlanTier;
  memberCount: number;
  totalVerifies: number;
  pooledQuota: number;
  /** memberCount × base tier monthly price (seat subscription). */
  baseSubscriptionCents: number;
  /** memberCount × duesPerMemberCents. */
  duesCents: number;
  overageVerifies: number;
  /** Pooled metered overage, or `null` for a hard-stop tier. */
  overageCents: number | null;
  /** baseSubscription + dues + overage (overage treated as 0 when null). */
  totalMonthlyCents: number;
  /** Per-member allocation of the total, proportional to usage. */
  perMemberTotalCents: number[];
}

/**
 * Full cooperative quote: what the co-op pays this month and how that total
 * apportions back to members. This is the number a co-op admin sees in the
 * dashboard and the number the pitch quotes.
 */
export function coopQuote(input: CoopQuoteInput): CoopQuote {
  const { tier, memberVerifies } = input;
  const duesPerMemberCents = input.duesPerMemberCents ?? 0;
  assertNonNegative(duesPerMemberCents, 'duesPerMemberCents');
  assertCoopBaseTier(tier, 'coopQuote');
  const plan = getPlan(tier);
  const seatPriceCents = requireSeatPrice(plan, 'coopQuote');
  const memberCount = memberVerifies.length;
  assertPositiveIntMembers(memberCount);

  const totalVerifies = memberVerifies.reduce((a, b) => a + b, 0);
  const {
    pooledQuota: quota,
    overageVerifies,
    overageCents,
  } = poolOverage(tier, totalVerifies, memberCount);

  const baseSubscriptionCents = seatPriceCents * memberCount;
  const duesCents = duesPerMemberCents * memberCount;
  const overageComponent = overageCents ?? 0;
  const totalMonthlyCents = baseSubscriptionCents + duesCents + overageComponent;

  // Apportion the whole bill to members: the flat components (base + dues)
  // split evenly per seat; the usage-driven overage splits by consumption.
  const flatPerMember = (baseSubscriptionCents + duesCents) / memberCount;
  const overageShare = splitOverage(overageComponent, memberVerifies);
  const perMemberTotalCents = memberVerifies.map((_, i) =>
    roundCents(flatPerMember + overageShare[i]),
  );

  return {
    tier,
    memberCount,
    totalVerifies,
    pooledQuota: quota,
    baseSubscriptionCents,
    duesCents,
    overageVerifies,
    overageCents,
    totalMonthlyCents: roundCents(totalMonthlyCents),
    perMemberTotalCents,
  };
}

export interface CoopSavings {
  /** What members pay buying the same tier individually (no pooling). */
  individualTotalCents: number;
  /** What the co-op pays with a shared pooled meter. */
  cooperativeTotalCents: number;
  /** individual − cooperative (≥ 0; pooling can only reduce overage). */
  savedCents: number;
  /** savedCents / individualTotalCents, in [0, 1). 0 when nobody overages. */
  savedFraction: number;
  /** Overage the co-op avoided purely by pooling idle quota. */
  overageAvoidedVerifies: number;
}

/**
 * The pitch number. Compare a set of members buying a metered tier
 * INDIVIDUALLY (each pays their own overage the moment they cross their own
 * per-seat quota, wasting neighbours' idle quota) against the SAME members
 * pooling one shared meter on the co-op.
 *
 * The base subscription is identical either way (memberCount × tier price), so
 * every dollar of savings is overage the pool absorbed. The result is always
 * `savedCents ≥ 0` — pooling is a Pareto improvement, which is exactly why the
 * cooperative model is honest to pitch.
 */
export function coopSavingsVsIndividual(input: CoopQuoteInput): CoopSavings {
  const { tier, memberVerifies } = input;
  assertCoopBaseTier(tier, 'coopSavingsVsIndividual');
  const plan = getPlan(tier);
  const seatPriceCents = requireSeatPrice(plan, 'coopSavingsVsIndividual');
  const memberCount = memberVerifies.length;
  assertPositiveIntMembers(memberCount);

  const perSeatQuota = plan.monthlyVerifyQuota;
  const rateCentsPerVerify =
    plan.overagePerCallE4 == null ? 0 : overageToCents(plan.overagePerCallE4);

  // Individual: each member overages against their OWN per-seat quota.
  const individualOverageVerifies = memberVerifies.reduce(
    (sum, v) => sum + Math.max(0, v - perSeatQuota),
    0,
  );
  // Cooperative: overage against the shared pool only.
  const total = memberVerifies.reduce((a, b) => a + b, 0);
  const coopOverageVerifies = Math.max(0, total - perSeatQuota * memberCount);

  const base = seatPriceCents * memberCount;
  const individualTotalCents = roundCents(base + individualOverageVerifies * rateCentsPerVerify);
  const cooperativeTotalCents = roundCents(base + coopOverageVerifies * rateCentsPerVerify);
  const savedCents = roundCents(individualTotalCents - cooperativeTotalCents);

  return {
    individualTotalCents,
    cooperativeTotalCents,
    savedCents,
    savedFraction: individualTotalCents === 0 ? 0 : savedCents / individualTotalCents,
    overageAvoidedVerifies: individualOverageVerifies - coopOverageVerifies,
  };
}

function assertCoopBaseTier(tier: PlanTier, fn: string): void {
  if (!isCoopBaseTier(tier)) {
    throw new Error(
      `${fn}: ${tier} is not a cooperative base tier (must be one of ${COOP_BASE_TIERS.join(', ')}); ` +
        `FREE is a lifetime trial and ENTERPRISE is custom-invoiced`,
    );
  }
}

/** A metered base tier always has a numeric seat price; this narrows it for TS. */
function requireSeatPrice(plan: PlanDefinition, fn: string): number {
  if (plan.monthlyPriceCents == null) {
    throw new Error(`${fn}: ${plan.tier} has no public monthly seat price`);
  }
  return plan.monthlyPriceCents;
}

function assertPositiveIntMembers(memberCount: number): void {
  if (!Number.isInteger(memberCount) || memberCount < 1) {
    throw new Error(`cooperative requires an integer memberCount ≥ 1, got ${memberCount}`);
  }
}

function assertNonNegative(value: number, name: string): void {
  if (!(value >= 0)) {
    throw new Error(`${name} must be ≥ 0, got ${value}`);
  }
}
