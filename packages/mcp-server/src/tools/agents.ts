import type { AgentRuntime, Cerniq } from '@cerniq/sdk';

import type { ToolDefinition } from './registry.js';

const RUNTIMES: readonly AgentRuntime[] = [
  'OPENAI',
  'ANTHROPIC',
  'GOOGLE',
  'HUGGINGFACE',
  'CUSTOM',
];

function asRuntime(v: unknown): AgentRuntime {
  return typeof v === 'string' && (RUNTIMES as readonly string[]).includes(v)
    ? (v as AgentRuntime)
    : 'CUSTOM';
}

export function registerAgentsTools(cerniq: Cerniq, registry: Map<string, ToolDefinition>): void {
  // Maps to the SDK `agents.register` — CERNIQ receives only the public key
  // (ADR-0002). The MCP tool name stays `cerniq.agents.create` (ADR-0008 §2
  // stable name); the handler calls the current SDK method.
  registry.set('cerniq.agents.create', {
    name: 'cerniq.agents.create',
    description:
      "Register a new agent with CERNIQ. The caller must supply the agent's base64url Ed25519 public key — " +
      'CERNIQ never receives the private key (ADR-0002).',
    inputSchema: {
      type: 'object',
      properties: {
        public_key: {
          type: 'string',
          description: 'base64url-encoded Ed25519 public key (32 bytes).',
        },
        label: { type: 'string', description: 'Human-readable agent label.' },
        runtime: {
          type: 'string',
          enum: [...RUNTIMES],
          description: 'Agent runtime. Defaults to CUSTOM.',
        },
        model: { type: 'string', description: 'Optional model identifier.' },
      },
      required: ['public_key'],
      additionalProperties: false,
    },
    handler: async (args) =>
      await cerniq.agents.register({
        publicKey: String(args.public_key),
        runtime: asRuntime(args.runtime),
        label: typeof args.label === 'string' ? args.label : undefined,
        model: typeof args.model === 'string' ? args.model : undefined,
      }),
  });

  registry.set('cerniq.agents.get', {
    name: 'cerniq.agents.get',
    description: 'Fetch one agent by id.',
    inputSchema: {
      type: 'object',
      properties: { agent_id: { type: 'string' } },
      required: ['agent_id'],
      additionalProperties: false,
    },
    handler: async (args) => await cerniq.agents.get(String(args.agent_id)),
  });

  registry.set('cerniq.agents.status', {
    name: 'cerniq.agents.status',
    description: "Fetch an agent's current status and trust band/score.",
    inputSchema: {
      type: 'object',
      properties: { agent_id: { type: 'string' } },
      required: ['agent_id'],
      additionalProperties: false,
    },
    handler: async (args) => await cerniq.agents.status(String(args.agent_id)),
  });

  registry.set('cerniq.agents.revoke', {
    name: 'cerniq.agents.revoke',
    description:
      'Revoke an agent. Subsequent verify calls return AGENT_REVOKED. Reversible only by re-creating ' +
      'the agent under a new id (ADR-0004).',
    inputSchema: {
      type: 'object',
      properties: { agent_id: { type: 'string' } },
      required: ['agent_id'],
      additionalProperties: false,
    },
    handler: async (args) => {
      await cerniq.agents.revoke(String(args.agent_id));
    },
  });
}
