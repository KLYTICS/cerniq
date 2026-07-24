import { NotFoundException } from '@nestjs/common';

import type { AuthenticatedKey } from '../auth/api-key.service';

import type { AgentTrustExplanation, BateService } from './bate.service';
import { BateTrustController } from './bate.trust.controller';

const AUTH = { principalId: 'prn_A', scope: 'FULL' } as unknown as AuthenticatedKey;

function makeService(
  result: AgentTrustExplanation | null,
): jest.Mocked<Pick<BateService, 'explainTrust'>> {
  return { explainTrust: jest.fn().mockResolvedValue(result) };
}

const NARRATIVE: AgentTrustExplanation = {
  agentId: 'agt_1',
  narrative: {
    score: 620,
    delta: 10,
    band: {
      band: 'VERIFIED',
      bandFloor: 500,
      marginAboveFloor: 120,
      nextBandUp: 'PLATINUM',
      pointsToNextBandUp: 130,
      bandBelow: 'WATCH',
    },
    topDrivers: [],
    summary: 'Trust score 620/1000 (VERIFIED band).',
    weights: { version: 'v1.1.0', status: 'interim-default', note: 'OD-001' },
  },
  stored: { score: 610, band: 'VERIFIED' },
  signalWindowDays: 30,
  signalsConsidered: 3,
};

describe('BateTrustController', () => {
  it('scopes the explanation to the authenticated principal', async () => {
    const service = makeService(NARRATIVE);
    const controller = new BateTrustController(service as unknown as BateService);
    const out = await controller.explain(AUTH, 'agt_1');
    expect(service.explainTrust).toHaveBeenCalledWith('prn_A', 'agt_1');
    expect(out.narrative.band.band).toBe('VERIFIED');
  });

  it('returns 404 (not 403) when the agent is not owned by the principal', async () => {
    const service = makeService(null);
    const controller = new BateTrustController(service as unknown as BateService);
    await expect(controller.explain(AUTH, 'agt_other')).rejects.toBeInstanceOf(NotFoundException);
  });
});
