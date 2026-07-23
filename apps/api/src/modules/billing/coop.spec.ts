import {
  COOP_BASE_TIERS,
  coopQuote,
  coopSavingsVsIndividual,
  isCoopBaseTier,
  poolOverage,
  pooledQuota,
  roundCents,
  splitOverage,
} from './coop';

// Ground truth from plans.ts (ADR-0014):
//   DEVELOPER: $49  (4_900¢),  50_000 verifies/mo, overage 8 (= $0.0008 = 0.08¢/verify)
//   GROWTH   : $299 (29_900¢), 500_000 verifies/mo, overage 8

describe('Cooperative pooled billing (ADR-0015)', () => {
  describe('base tier restriction', () => {
    it('only DEVELOPER and GROWTH are cooperative base tiers', () => {
      expect([...COOP_BASE_TIERS].sort()).toEqual(['DEVELOPER', 'GROWTH']);
      expect(isCoopBaseTier('DEVELOPER')).toBe(true);
      expect(isCoopBaseTier('GROWTH')).toBe(true);
      expect(isCoopBaseTier('FREE')).toBe(false);
      expect(isCoopBaseTier('ENTERPRISE')).toBe(false);
    });

    it('coopQuote rejects FREE (lifetime trial) and ENTERPRISE (custom-invoiced)', () => {
      expect(() => coopQuote({ tier: 'FREE', memberVerifies: [1] })).toThrow(
        /not a cooperative base tier/,
      );
      expect(() => coopQuote({ tier: 'ENTERPRISE', memberVerifies: [1] })).toThrow(
        /not a cooperative base tier/,
      );
    });
  });

  describe('pooledQuota', () => {
    it('pools the per-seat quota across members', () => {
      expect(pooledQuota('DEVELOPER', 3)).toBe(150_000); // 50k × 3
      expect(pooledQuota('GROWTH', 4)).toBe(2_000_000); // 500k × 4
    });

    it('rejects a non-integer or sub-1 member count', () => {
      expect(() => pooledQuota('DEVELOPER', 0)).toThrow(/memberCount ≥ 1/);
      expect(() => pooledQuota('DEVELOPER', 2.5)).toThrow(/memberCount ≥ 1/);
    });
  });

  describe('poolOverage', () => {
    it('is zero cost while aggregate usage stays within the pool', () => {
      const r = poolOverage('DEVELOPER', 149_999, 3);
      expect(r.pooledQuota).toBe(150_000);
      expect(r.overageVerifies).toBe(0);
      expect(r.overageCents).toBe(0);
    });

    it('meters aggregate overage at the base tier rate', () => {
      const r = poolOverage('DEVELOPER', 200_000, 3); // pool 150k → 50k over
      expect(r.overageVerifies).toBe(50_000);
      expect(r.overageCents).toBe(50_000 * 0.08); // 4_000¢ = $40
    });
  });

  describe('splitOverage', () => {
    it('splits proportionally and conserves the total exactly', () => {
      const parts = splitOverage(4_000, [100_000, 60_000, 40_000]);
      expect(parts).toEqual([2_000, 1_200, 800]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(4_000);
    });

    it('absorbs rounding into the largest fractional share (conservation)', () => {
      const parts = splitOverage(100, [1, 1, 1]); // 33.33.. each
      expect(roundCents(parts.reduce((a, b) => a + b, 0))).toBe(100);
      expect(Math.max(...parts)).toBeCloseTo(33.334, 3);
    });

    it('returns zeros when there is no overage or no usage', () => {
      expect(splitOverage(0, [1, 2, 3])).toEqual([0, 0, 0]);
      expect(splitOverage(500, [0, 0])).toEqual([0, 0]);
      expect(splitOverage(500, [])).toEqual([]);
    });
  });

  describe('coopQuote', () => {
    it('bills seats + dues + pooled overage and apportions to members', () => {
      // 3 DEVELOPER seats, aggregate 210k verifies (pool 150k → 60k over).
      const q = coopQuote({ tier: 'DEVELOPER', memberVerifies: [120_000, 30_000, 60_000] });
      expect(q.memberCount).toBe(3);
      expect(q.totalVerifies).toBe(210_000);
      expect(q.pooledQuota).toBe(150_000);
      expect(q.baseSubscriptionCents).toBe(14_700); // 4_900 × 3
      expect(q.duesCents).toBe(0);
      expect(q.overageVerifies).toBe(60_000);
      expect(q.overageCents).toBe(4_800); // 60k × 0.08¢
      expect(q.totalMonthlyCents).toBe(19_500); // 14_700 + 4_800
      // Per-member allocations sum back to the total (within display rounding).
      const sum = q.perMemberTotalCents.reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - q.totalMonthlyCents)).toBeLessThanOrEqual(0.02);
    });

    it('adds per-member admin dues to the flat component', () => {
      const q = coopQuote({
        tier: 'DEVELOPER',
        memberVerifies: [1_000, 1_000],
        duesPerMemberCents: 500,
      });
      expect(q.baseSubscriptionCents).toBe(9_800); // 4_900 × 2
      expect(q.duesCents).toBe(1_000); // 500 × 2
      expect(q.overageCents).toBe(0);
      expect(q.totalMonthlyCents).toBe(10_800);
      expect(q.perMemberTotalCents).toEqual([5_400, 5_400]); // even split, no overage
    });
  });

  describe('coopSavingsVsIndividual — the pitch number', () => {
    it('pooling absorbs idle quota: members save exactly the avoided overage', () => {
      // One heavy member (80k, 30k over own 50k seat) + two light members whose
      // idle quota (40k + 30k) more than covers the spike once pooled.
      const s = coopSavingsVsIndividual({
        tier: 'DEVELOPER',
        memberVerifies: [80_000, 10_000, 20_000],
      });
      expect(s.individualTotalCents).toBe(17_100); // 14_700 base + 30k×0.08¢ (2_400)
      expect(s.cooperativeTotalCents).toBe(14_700); // pool 150k > 110k total → no overage
      expect(s.savedCents).toBe(2_400); // $24 saved
      expect(s.overageAvoidedVerifies).toBe(30_000);
      expect(s.savedFraction).toBeCloseTo(2_400 / 17_100, 6);
    });

    it('pooling is never worse than buying individually (Pareto property)', () => {
      const cases = [
        [10_000, 20_000, 30_000],
        [500_000, 0, 0],
        [60_000, 60_000, 60_000, 60_000],
        [49_999, 50_001],
      ];
      for (const memberVerifies of cases) {
        const s = coopSavingsVsIndividual({ tier: 'GROWTH', memberVerifies });
        expect(s.savedCents).toBeGreaterThanOrEqual(0);
        expect(s.cooperativeTotalCents).toBeLessThanOrEqual(s.individualTotalCents);
      }
    });

    it('savings are zero when nobody exceeds their own seat quota', () => {
      const s = coopSavingsVsIndividual({
        tier: 'DEVELOPER',
        memberVerifies: [10_000, 20_000, 5_000],
      });
      expect(s.savedCents).toBe(0);
      expect(s.savedFraction).toBe(0);
    });
  });
});
