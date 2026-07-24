// BATE score explainability — turns a raw ScoringExplanation into a defensible,
// human-readable narrative for the "why is my agent at 620?" question a
// security lead or a co-op treasurer will ask.
//
// WHY THIS EXISTS: `BateScorer.explain()` already returns per-signal
// contributors, but a pitch/audit-grade answer also needs (a) BAND CONTEXT
// (which trust band, and exactly how many points to the next one), (b) the
// TOP DRIVERS ranked by impact in plain language, and (c) honest WEIGHTS
// PROVENANCE — the score is only as defensible as the disclosure that its
// weights are the interim OD-001 default vs. an operator-signed set. We never
// fabricate weights; we disclose their status.
//
// PURE: no NestJS, no DB, no I/O. Reads the canonical band thresholds from
// `@cerniq/types` (the same constant the dashboard + relying parties use, so a
// band never means two different things). Not wired into any controller — the
// dashboard "why did my score change" panel and a `bate explain` CLI/endpoint
// are the surfacing step.

import { TRUST_BAND_THRESHOLDS } from '@cerniq/types';

import type { ScoringExplanation } from './bate.scorer';

/** The four trust bands, exactly as `@cerniq/types` defines them. */
export type TrustBandName = keyof typeof TRUST_BAND_THRESHOLDS;

/** Bands ordered low → high by their score floor. */
const BANDS_ASC: { band: TrustBandName; floor: number }[] = (
  Object.entries(TRUST_BAND_THRESHOLDS) as [TrustBandName, number][]
)
  .map(([band, floor]) => ({ band, floor }))
  .sort((a, b) => a.floor - b.floor);

export interface BandContext {
  band: TrustBandName;
  /** Score floor of the current band. */
  bandFloor: number;
  /** Headroom before dropping a band (`score - bandFloor`). */
  marginAboveFloor: number;
  /** The next band up, or `null` if already at the top. */
  nextBandUp: TrustBandName | null;
  /** Points needed to reach `nextBandUp`, or `null` at the top. */
  pointsToNextBandUp: number | null;
  /** The band immediately below, or `null` at the bottom. */
  bandBelow: TrustBandName | null;
}

export interface BateDriver {
  kind: string;
  delta: number;
  direction: 'raised' | 'lowered' | 'neutral';
  reason: string;
}

export type WeightsStatus = 'interim-default' | 'operator-signed';

export interface WeightsProvenance {
  version: string;
  status: WeightsStatus;
  /** Plain-language disclosure of what the weights are and their sign-off state. */
  note: string;
}

export interface BateScoreNarrative {
  score: number;
  /** Net change this scoring window. */
  delta: number;
  band: BandContext;
  /** Contributors ranked by absolute impact, most significant first. */
  topDrivers: BateDriver[];
  /** One-line, plain-language summary suitable for a dashboard or a pitch. */
  summary: string;
  weights: WeightsProvenance;
}

export interface ExplainOptions {
  /**
   * Whether the weights table has been operator-signed (OD-001). Defaults to
   * `'interim-default'` — we do NOT claim operator sign-off that hasn't
   * happened. Flip to `'operator-signed'` only once OD-001 is DECIDED.
   */
  weightsStatus?: WeightsStatus;
  /** Max drivers to include (default 5). */
  maxDrivers?: number;
}

/** Classify a raw score into its trust band using the canonical thresholds. */
export function classifyBand(score: number): TrustBandName {
  let current: TrustBandName = BANDS_ASC[0].band; // lowest floor (FLAGGED)
  for (const { band, floor } of BANDS_ASC) {
    if (score >= floor) current = band;
  }
  return current;
}

/** Full band context: current band + distance to the neighbouring bands. */
export function bandContext(score: number): BandContext {
  const band = classifyBand(score);
  const idx = BANDS_ASC.findIndex((b) => b.band === band);
  const bandFloor = BANDS_ASC[idx].floor;
  const up = idx < BANDS_ASC.length - 1 ? BANDS_ASC[idx + 1] : null;
  const below = idx > 0 ? BANDS_ASC[idx - 1] : null;
  return {
    band,
    bandFloor,
    marginAboveFloor: score - bandFloor,
    nextBandUp: up ? up.band : null,
    pointsToNextBandUp: up ? Math.max(0, up.floor - score) : null,
    bandBelow: below ? below.band : null,
  };
}

function direction(delta: number): BateDriver['direction'] {
  if (delta > 0) return 'raised';
  if (delta < 0) return 'lowered';
  return 'neutral';
}

function provenance(version: string, status: WeightsStatus): WeightsProvenance {
  const note =
    status === 'operator-signed'
      ? `Operator-signed weights (${version}).`
      : `Interim default weights (${version}). OPERATOR-INPUT-NEEDED: OD-001 — the ` +
        `score's basis is fully disclosed, but the weight table is not yet operator-signed.`;
  return { version, status, note };
}

/**
 * Build the defensible narrative from a raw `ScoringExplanation`.
 *
 * Deterministic and side-effect-free; the caller supplies the explanation
 * (from `BateScorer.explain(...)`) and, optionally, the operator sign-off state.
 */
export function explainBateScore(
  explanation: ScoringExplanation,
  opts: ExplainOptions = {},
): BateScoreNarrative {
  const maxDrivers = opts.maxDrivers ?? 5;
  const band = bandContext(explanation.finalScore);

  const topDrivers: BateDriver[] = [...explanation.contributors]
    .filter((c) => c.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, maxDrivers)
    .map((c) => ({
      kind: c.kind,
      delta: c.delta,
      direction: direction(c.delta),
      reason: c.reason,
    }));

  const weights = provenance(explanation.weightsVersion, opts.weightsStatus ?? 'interim-default');

  const driverPhrase =
    topDrivers.length === 0
      ? 'no signals moved the score this window'
      : topDrivers
          .slice(0, 3)
          .map((d) => `${d.kind} ${d.delta > 0 ? '+' : ''}${d.delta}`)
          .join(', ');

  const toNext =
    band.pointsToNextBandUp === null
      ? 'already at the top band'
      : `${band.pointsToNextBandUp} point(s) below ${band.nextBandUp}`;

  const summary =
    `Trust score ${explanation.finalScore}/1000 (${band.band} band). ` +
    `This window: ${explanation.delta > 0 ? '+' : ''}${explanation.delta} net (${driverPhrase}). ` +
    `${toNext}. ${weights.status === 'interim-default' ? 'Weights: interim default (OD-001).' : 'Weights: operator-signed.'}`;

  return {
    score: explanation.finalScore,
    delta: explanation.delta,
    band,
    topDrivers,
    summary,
    weights,
  };
}
