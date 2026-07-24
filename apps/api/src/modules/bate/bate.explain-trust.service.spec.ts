import type { PrismaService } from '../../common/prisma/prisma.service';
import type { RedisService } from '../../common/redis/redis.service';

import type { BateScorer, ScoringExplanation } from './bate.scorer';
import { BateService } from './bate.service';
import type { BateRecomputeWorker } from './bate.worker';

// Minimal stubs — explainTrust only touches agentIdentity.findFirst,
// bateSignal.findMany, and scorer.explain.
function makeService(opts: {
  agent: { id: string; trustScore: number; trustBand: string; createdAt: Date } | null;
  signals?: unknown[];
  explanation?: ScoringExplanation;
}) {
  const findFirst = jest.fn().mockResolvedValue(opts.agent);
  const findMany = jest.fn().mockResolvedValue(opts.signals ?? []);
  const explain = jest.fn().mockReturnValue(
    opts.explanation ?? {
      finalScore: opts.agent?.trustScore ?? 0,
      delta: 0,
      contributors: [],
      weightsVersion: 'v-test',
    },
  );

  const prisma = {
    agentIdentity: { findFirst },
    bateSignal: { findMany },
  } as unknown as PrismaService;
  const scorer = { explain } as unknown as BateScorer;

  const service = new BateService(
    prisma,
    {} as unknown as RedisService,
    scorer,
    {} as unknown as BateRecomputeWorker,
  );
  return { service, findFirst, findMany, explain };
}

describe('BateService.explainTrust', () => {
  const agent = {
    id: 'agt_1',
    trustScore: 620,
    trustBand: 'VERIFIED',
    createdAt: new Date('2026-01-01'),
  };

  it('scopes the agent query by principalId (tenant isolation)', async () => {
    const { service, findFirst } = makeService({ agent });
    await service.explainTrust('prn_A', 'agt_1');
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'agt_1', principalId: 'prn_A' } }),
    );
  });

  it('returns null when the agent is not found under the principal', async () => {
    const { service } = makeService({ agent: null });
    expect(await service.explainTrust('prn_A', 'agt_x')).toBeNull();
  });

  it('returns the narrative + stored score/band + signal count', async () => {
    const { service } = makeService({
      agent,
      signals: [{}, {}, {}],
      explanation: {
        finalScore: 620,
        delta: 10,
        weightsVersion: 'v1.1.0',
        contributors: [{ kind: 'CLEAN_TX', delta: 40, reason: 'clean' }],
      },
    });
    const out = await service.explainTrust('prn_A', 'agt_1');
    expect(out).not.toBeNull();
    expect(out!.narrative.band.band).toBe('VERIFIED');
    expect(out!.narrative.topDrivers[0].kind).toBe('CLEAN_TX');
    expect(out!.stored).toEqual({ score: 620, band: 'VERIFIED' });
    expect(out!.signalsConsidered).toBe(3);
    expect(out!.signalWindowDays).toBe(30);
    // Provenance defaults to interim-default (never claims sign-off).
    expect(out!.narrative.weights.status).toBe('interim-default');
  });
});
