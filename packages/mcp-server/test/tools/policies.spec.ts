import { describe, it, expect, vi } from 'vitest';
import { registerPoliciesTools } from '../../src/tools/policies';
import type { ToolDefinition } from '../../src/tools/registry';

function buildCerniq() {
  return {
    policies: {
      create: vi.fn(async () => ({ policyId: 'pol_1', signedToken: 'jwt', expiresAt: 'x' })),
      list: vi.fn(async () => []),
      revoke: vi.fn(async () => undefined),
    },
  };
}

describe('cerniq.policies.* tools', () => {
  it('registers three tools', () => {
    const reg = new Map<string, ToolDefinition>();
    registerPoliciesTools(buildCerniq() as never, reg);
    expect(reg.size).toBe(3);
    for (const name of [
      'cerniq.policies.create',
      'cerniq.policies.list',
      'cerniq.policies.revoke',
    ]) {
      expect(reg.has(name)).toBe(true);
    }
  });

  it('cerniq.policies.create calls create(agentId, {scopes, expiresAt}) with mapped scope shape', async () => {
    const cerniq = buildCerniq();
    const reg = new Map<string, ToolDefinition>();
    registerPoliciesTools(cerniq as never, reg);
    await reg.get('cerniq.policies.create')!.handler({
      agent_id: 'agt_1',
      scopes: [
        {
          category: 'commerce',
          spend_limit: { currency: 'USD', max_per_transaction: 100 },
          allowed_domains: ['example.com'],
        },
      ],
      expires_in_seconds: 3600,
    });
    expect(cerniq.policies.create).toHaveBeenCalledWith('agt_1', {
      label: undefined,
      scopes: [
        {
          category: 'commerce',
          spendLimit: {
            currency: 'USD',
            maxPerTransaction: 100,
            maxPerDay: undefined,
            maxPerMonth: undefined,
          },
          allowedDomains: ['example.com'],
        },
      ],
      expiresAt: expect.any(Date),
    });
  });

  it('cerniq.policies.list lists by agent id', async () => {
    const cerniq = buildCerniq();
    const reg = new Map<string, ToolDefinition>();
    registerPoliciesTools(cerniq as never, reg);
    await reg.get('cerniq.policies.list')!.handler({ agent_id: 'agt_1' });
    expect(cerniq.policies.list).toHaveBeenCalledWith('agt_1');
  });

  it('cerniq.policies.revoke revokes by (agentId, policyId)', async () => {
    const cerniq = buildCerniq();
    const reg = new Map<string, ToolDefinition>();
    registerPoliciesTools(cerniq as never, reg);
    await reg.get('cerniq.policies.revoke')!.handler({ agent_id: 'agt_1', policy_id: 'pol_1' });
    expect(cerniq.policies.revoke).toHaveBeenCalledWith('agt_1', 'pol_1');
  });
});
