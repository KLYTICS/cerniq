import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiSecurity, ApiTags } from '@nestjs/swagger';

import { Auth } from '../../common/decorators/auth.decorator';
import type { AuthenticatedKey } from '../auth/api-key.service';

import { BateService, type AgentTrustExplanation } from './bate.service';

// Response shape for OpenAPI. The canonical typed contract is
// `AgentTrustExplanation` (bate.service.ts); these classes document it for the
// generated /docs. Nested narrative fields are documented at one level to keep
// the surface readable — the full shape is stable and additive.
class WeightsProvenanceDto {
  @ApiProperty({ example: 'v1.1.0-dpop-2026-05-02' }) version!: string;
  @ApiProperty({ enum: ['interim-default', 'operator-signed'], example: 'interim-default' })
  status!: 'interim-default' | 'operator-signed';
  @ApiProperty({
    description: 'Plain-language disclosure of the weight table and its sign-off state.',
  })
  note!: string;
}

class BateScoreNarrativeDto {
  @ApiProperty({ example: 620 }) score!: number;
  @ApiProperty({ example: 10, description: 'Net change over the current signal window.' })
  delta!: number;
  @ApiProperty({
    type: Object,
    description: 'Band context: current band, floor margin, and points to the next band.',
  })
  band!: Record<string, unknown>;
  @ApiProperty({
    type: [Object],
    description: 'Top drivers ranked by absolute impact (kind, delta, direction, reason).',
  })
  topDrivers!: Record<string, unknown>[];
  @ApiProperty({ description: 'One-line plain-language summary.' }) summary!: string;
  @ApiProperty({ type: WeightsProvenanceDto }) weights!: WeightsProvenanceDto;
}

class AgentTrustExplanationDto {
  @ApiProperty() agentId!: string;
  @ApiProperty({ type: BateScoreNarrativeDto }) narrative!: BateScoreNarrativeDto;
  @ApiProperty({
    type: Object,
    description:
      'Score/band currently persisted (may lag the narrative if the worker has not run).',
  })
  stored!: { score: number; band: string };
  @ApiProperty({ example: 30 }) signalWindowDays!: number;
  @ApiProperty({ example: 42 }) signalsConsidered!: number;
}

@ApiTags('Trust')
@Controller('agents/:agentId/trust')
export class BateTrustController {
  constructor(private readonly bate: BateService) {}

  @Get('explain')
  @ApiSecurity('ApiKeyAuth')
  @ApiOperation({
    summary: 'Explain an agent’s BATE trust score.',
    description:
      'Read-only. Returns band context (how far to the next band), the top drivers ranked by impact, ' +
      'and honest weights provenance (interim-default vs. operator-signed, OD-001). Scoped to the ' +
      'caller’s principal — a principal can only explain its own agents.',
  })
  @ApiOkResponse({ type: AgentTrustExplanationDto })
  async explain(
    @Auth() auth: AuthenticatedKey,
    @Param('agentId') agentId: string,
  ): Promise<AgentTrustExplanation> {
    const result = await this.bate.explainTrust(auth.principalId, agentId);
    if (!result) {
      // 404, not 403 — no cross-tenant existence leak (matches the report path).
      throw new NotFoundException({ error: 'AGENT_NOT_FOUND', message: 'Agent not found.' });
    }
    return result;
  }
}
