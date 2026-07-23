// Tool registry — every CERNIQ-as-MCP tool is registered here. The names
// are the public API of this package (ADR-0008 §2). They MAY NOT be
// renamed without an ADR + minor version bump on the CERNIQ API spec.
//
// Reconciled 2026-07-23 to the current `@cerniq/sdk` surface: dropped
// `cerniq.agents.list` (no SDK/list method today) and `cerniq.policies.get`
// (no get-by-policy-id endpoint — `policies.list(agentId)` is the read path),
// and added `cerniq.agents.status`. These never shipped (the package did not
// typecheck against the SDK), so removing them is a drift correction, not a
// breaking change to a live contract. Re-add when the SDK/API grow the methods.
export const TOOL_NAMES = [
  'cerniq.verify',
  'cerniq.agents.create',
  'cerniq.agents.get',
  'cerniq.agents.status',
  'cerniq.agents.revoke',
  'cerniq.policies.create',
  'cerniq.policies.list',
  'cerniq.policies.revoke',
  'cerniq.audit.search',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}
