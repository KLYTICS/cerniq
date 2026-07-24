import type { ScoringExplanation } from './bate.scorer';
import { bandContext, classifyBand, explainBateScore } from './bate.explain';

function explanation(over: Partial<ScoringExplanation> = {}): ScoringExplanation {
  return {
    finalScore: 620,
    delta: 10,
    weightsVersion: 'v1.1.0-dpop-2026-05-02',
    contributors: [
      { kind: 'CLEAN_TX', delta: 40, reason: 'clean transactions this window' },
      { kind: 'GEO_INCONSISTENCY', delta: -30, reason: 'geographic inconsistency' },
      { kind: 'AGE_COHORT', delta: 5, reason: 'account age bonus' },
    ],
    ...over,
  };
}

describe('BATE explainability', () => {
  describe('classifyBand (canonical @cerniq/types thresholds)', () => {
    it('maps scores to bands at the exact boundaries', () => {
      expect(classifyBand(1000)).toBe('PLATINUM');
      expect(classifyBand(750)).toBe('PLATINUM');
      expect(classifyBand(749)).toBe('VERIFIED');
      expect(classifyBand(500)).toBe('VERIFIED');
      expect(classifyBand(499)).toBe('WATCH');
      expect(classifyBand(250)).toBe('WATCH');
      expect(classifyBand(249)).toBe('FLAGGED');
      expect(classifyBand(0)).toBe('FLAGGED');
    });
  });

  describe('bandContext', () => {
    it('reports distance to the neighbouring bands', () => {
      const c = bandContext(620);
      expect(c.band).toBe('VERIFIED');
      expect(c.bandFloor).toBe(500);
      expect(c.marginAboveFloor).toBe(120);
      expect(c.nextBandUp).toBe('PLATINUM');
      expect(c.pointsToNextBandUp).toBe(130); // 750 - 620
      expect(c.bandBelow).toBe('WATCH');
    });

    it('has no next band at the top and no band below at the bottom', () => {
      const top = bandContext(800);
      expect(top.band).toBe('PLATINUM');
      expect(top.nextBandUp).toBeNull();
      expect(top.pointsToNextBandUp).toBeNull();

      const bottom = bandContext(10);
      expect(bottom.band).toBe('FLAGGED');
      expect(bottom.bandBelow).toBeNull();
    });
  });

  describe('explainBateScore', () => {
    it('ranks drivers by absolute impact and tags direction', () => {
      const n = explainBateScore(explanation());
      expect(n.topDrivers.map((d) => d.kind)).toEqual([
        'CLEAN_TX',
        'GEO_INCONSISTENCY',
        'AGE_COHORT',
      ]);
      expect(n.topDrivers[0]).toMatchObject({ delta: 40, direction: 'raised' });
      expect(n.topDrivers[1]).toMatchObject({ delta: -30, direction: 'lowered' });
    });

    it('drops zero-delta contributors and caps to maxDrivers', () => {
      const n = explainBateScore(
        explanation({
          contributors: [
            { kind: 'A', delta: 0, reason: 'no-op' },
            { kind: 'B', delta: 10, reason: 'b' },
            { kind: 'C', delta: -20, reason: 'c' },
          ],
        }),
        { maxDrivers: 1 },
      );
      expect(n.topDrivers).toHaveLength(1);
      expect(n.topDrivers[0].kind).toBe('C'); // largest |delta|
    });

    it('discloses interim-default weights provenance by default (never claims sign-off)', () => {
      const n = explainBateScore(explanation());
      expect(n.weights.status).toBe('interim-default');
      expect(n.weights.version).toBe('v1.1.0-dpop-2026-05-02');
      expect(n.weights.note).toMatch(/OD-001/);
      expect(n.summary).toMatch(/interim default \(OD-001\)/);
    });

    it('reports operator-signed provenance only when told so', () => {
      const n = explainBateScore(explanation(), { weightsStatus: 'operator-signed' });
      expect(n.weights.status).toBe('operator-signed');
      expect(n.weights.note).toMatch(/Operator-signed/);
      expect(n.summary).toMatch(/operator-signed/);
    });

    it('summary carries score, band, net delta, and distance to next band', () => {
      const n = explainBateScore(explanation());
      expect(n.summary).toContain('620/1000');
      expect(n.summary).toContain('VERIFIED');
      expect(n.summary).toContain('+10 net');
      expect(n.summary).toContain('130 point(s) below PLATINUM');
    });

    it('handles a quiet window with no contributing signals', () => {
      const n = explainBateScore(explanation({ delta: 0, contributors: [] }));
      expect(n.topDrivers).toEqual([]);
      expect(n.summary).toContain('no signals moved the score');
    });
  });
});
