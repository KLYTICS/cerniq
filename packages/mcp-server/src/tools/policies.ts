import type { Cerniq, ScopeCategory } from '@cerniq/sdk';

import type { ToolDefinition } from './registry.js';

const SCOPE_CATEGORIES: readonly ScopeCategory[] = [
  'commerce',
  'data-read',
  'data-write',
  'communication',
  'scheduling',
];

const CURRENCIES = ['USD', 'EUR', 'GBP'] as const;
type Currency = (typeof CURRENCIES)[number];

interface ScopeInput {
  category?: unknown;
  spend_limit?: {
    currency?: unknown;
    max_per_transaction?: unknown;
    max_per_day?: unknown;
    max_per_month?: unknown;
  };
  allowed_domains?: unknown;
}

function asCategory(v: unknown): ScopeCategory {
  return typeof v === 'string' && (SCOPE_CATEGORIES as readonly string[]).includes(v)
    ? (v as ScopeCategory)
    : 'commerce';
}

function asCurrency(v: unknown): Currency {
  return typeof v === 'string' && (CURRENCIES as readonly string[]).includes(v)
    ? (v as Currency)
    : 'USD';
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' ? v : undefined;
}

export function registerPoliciesTools(cerniq: Cerniq, registry: Map<string, ToolDefinition>): void {
  registry.set('cerniq.policies.create', {
    name: 'cerniq.policies.create',
    description:
      'Issue a scoped policy for an agent. Returns a signed JWT (EdDSA) the agent presents at ' +
      '/v1/verify. Spend limits and merchant allow-lists are validated server-side.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string' },
        label: { type: 'string' },
        scopes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: [...SCOPE_CATEGORIES],
                description: 'Scope category.',
              },
              spend_limit: {
                type: 'object',
                properties: {
                  currency: { type: 'string', enum: [...CURRENCIES] },
                  max_per_transaction: { type: 'number' },
                  max_per_day: { type: 'number' },
                  max_per_month: { type: 'number' },
                },
                required: ['currency'],
              },
              allowed_domains: { type: 'array', items: { type: 'string' } },
            },
            required: ['category'],
          },
        },
        expires_in_seconds: { type: 'number', minimum: 60, maximum: 7776000 },
      },
      required: ['agent_id', 'scopes'],
      additionalProperties: false,
    },
    handler: async (args) => {
      const rawScopes = Array.isArray(args.scopes) ? (args.scopes as ScopeInput[]) : [];
      const scopes = rawScopes.map((s) => ({
        category: asCategory(s.category),
        ...(s.spend_limit
          ? {
              spendLimit: {
                currency: asCurrency(s.spend_limit.currency),
                maxPerTransaction: num(s.spend_limit.max_per_transaction),
                maxPerDay: num(s.spend_limit.max_per_day),
                maxPerMonth: num(s.spend_limit.max_per_month),
              },
            }
          : {}),
        ...(Array.isArray(s.allowed_domains)
          ? { allowedDomains: s.allowed_domains.map((d) => String(d)) }
          : {}),
      }));
      const seconds =
        typeof args.expires_in_seconds === 'number' ? args.expires_in_seconds : 30 * 24 * 60 * 60;
      return await cerniq.policies.create(String(args.agent_id), {
        label: typeof args.label === 'string' ? args.label : undefined,
        scopes,
        expiresAt: new Date(Date.now() + seconds * 1000),
      });
    },
  });

  registry.set('cerniq.policies.list', {
    name: 'cerniq.policies.list',
    description: 'List policies for an agent.',
    inputSchema: {
      type: 'object',
      properties: { agent_id: { type: 'string' } },
      required: ['agent_id'],
      additionalProperties: false,
    },
    handler: async (args) => await cerniq.policies.list(String(args.agent_id)),
  });

  registry.set('cerniq.policies.revoke', {
    name: 'cerniq.policies.revoke',
    description:
      'Revoke a policy immediately. All future verifies under this policy return POLICY_REVOKED.',
    inputSchema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string' },
        policy_id: { type: 'string' },
      },
      required: ['agent_id', 'policy_id'],
      additionalProperties: false,
    },
    handler: async (args) => {
      await cerniq.policies.revoke(String(args.agent_id), String(args.policy_id));
    },
  });
}
