import { describe, it, expect, vi } from 'vitest';
import { registerAgentsTools } from '../../src/tools/agents';
import type { ToolDefinition } from '../../src/tools/registry';

function buildCerniq() {
  return {
    agents: {
      register: vi.fn(async (args) => ({ agentId: 'agt_1', ...args })),
      get: vi.fn(async (id) => ({ agentId: id })),
      status: vi.fn(async (id) => ({ agentId: id, status: 'ACTIVE' })),
      revoke: vi.fn(async () => undefined),
    },
  };
}

describe('cerniq.agents.* tools', () => {
  it('registers four tools', () => {
    const reg = new Map<string, ToolDefinition>();
    registerAgentsTools(buildCerniq() as never, reg);
    expect(reg.size).toBe(4);
    for (const name of [
      'cerniq.agents.create',
      'cerniq.agents.get',
      'cerniq.agents.status',
      'cerniq.agents.revoke',
    ]) {
      expect(reg.has(name)).toBe(true);
    }
  });

  it('cerniq.agents.create maps to agents.register (public-key only, runtime default CUSTOM)', async () => {
    const cerniq = buildCerniq();
    const reg = new Map<string, ToolDefinition>();
    registerAgentsTools(cerniq as never, reg);
    await reg.get('cerniq.agents.create')!.handler({ public_key: 'AAAA', label: 'agent-x' });
    expect(cerniq.agents.register).toHaveBeenCalledWith({
      publicKey: 'AAAA',
      runtime: 'CUSTOM',
      label: 'agent-x',
      model: undefined,
    });
  });

  it('cerniq.agents.status fetches by id', async () => {
    const cerniq = buildCerniq();
    const reg = new Map<string, ToolDefinition>();
    registerAgentsTools(cerniq as never, reg);
    await reg.get('cerniq.agents.status')!.handler({ agent_id: 'agt_1' });
    expect(cerniq.agents.status).toHaveBeenCalledWith('agt_1');
  });

  it('cerniq.agents.revoke revokes by id', async () => {
    const cerniq = buildCerniq();
    const reg = new Map<string, ToolDefinition>();
    registerAgentsTools(cerniq as never, reg);
    await reg.get('cerniq.agents.revoke')!.handler({ agent_id: 'agt_1' });
    expect(cerniq.agents.revoke).toHaveBeenCalledWith('agt_1');
  });
});
