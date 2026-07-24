# CERNIQ — How to access and use it

> The single front door: how to reach a CERNIQ, get keys, install a client, and
> get your first `valid: true`. Honest about what's live vs. what you self-host
> today (see [`RELEASE_WAVE_01.md`](RELEASE_WAVE_01.md) for the go-live wave).

---

## 0. TL;DR

```sh
# 1. Get a CERNIQ running (local dev, ~30s)
docker compose -f infra/dev/docker-compose.dev.yml --env-file infra/dev/.env up -d --build
pnpm --filter @cerniq/api prisma:deploy
pnpm --filter @cerniq/scripts seed:demo     # prints a cerniq_sk_… management key
pnpm --filter @cerniq/api dev               # API on http://localhost:3000

# 2. First verify (TypeScript)
CERNIQ_API_KEY=cerniq_sk_… pnpm exec tsx examples/node-quickstart/src/quickstart.ts
```

That prints an agent registration, a signed request, and a verify decision.
That's the product.

---

## 1. Three ways to reach a CERNIQ

| Path                          | When                                           | Base URL                                              |
| ----------------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| **Local dev**                 | evaluating, building, demos                    | `http://localhost:3000`                               |
| **Self-hosted**               | you run the control plane (co-op / enterprise) | your domain                                           |
| **Managed** (`api.cerniq.io`) | hosted by CERNIQ                               | **planned** — not live yet; use local/self-host today |

The managed endpoint goes live in Release Wave 01. Until then, everything works
against a local or self-hosted API — the SDKs and examples default to
`http://localhost:4000`/`:3000` and take a `baseUrl`/`CERNIQ_API_BASE` override.

---

## 2. Get an API key

CERNIQ has **two key types** — never mix them:

| Key             | Prefix        | Header                | Who holds it                                                       |
| --------------- | ------------- | --------------------- | ------------------------------------------------------------------ |
| **Management**  | `cerniq_sk_…` | `X-CERNIQ-API-Key`    | the principal (you) — full agent/policy/audit control              |
| **Verify-only** | `cerniq_vk_…` | `X-CERNIQ-Verify-Key` | relying parties — can only call `/v1/verify` and read agent status |

Get one:

- **Local / demo**: `pnpm --filter @cerniq/scripts run seed:demo` mints and
  prints keys (the plaintext is shown once).
- **Dashboard**: the operator dashboard issues and rotates keys (gated on Auth0;
  see RELEASE_WAVE_01 P1).
- **CLI**: `cerniq login` (device-code) then `cerniq` commands (the Go binary,
  LAUNCH §9).

> Relying parties must only ever receive the `cerniq_vk_…` key. The management
> key can register and revoke agents; it never belongs in a merchant's verify
> path.

---

## 3. Install a client

Once the SDKs are published (Release Wave 01, §3):

```sh
# TypeScript / JavaScript
npm install @cerniq/sdk            # or: pnpm add @cerniq/sdk

# Python
pip install cerniq

# Relying-party offline verifier (the merchant/service side)
npm install @cerniq/verifier-rp

# MCP server (gate MCP tool calls)
npm install -g @cerniq/mcp-server  # bin: cerniq-mcp
```

Pre-publish (working in this repo), use the workspace packages directly — the
`examples/` do exactly that.

**CLI** (Go single binary — GitHub Releases + Homebrew):

```sh
brew install klytics/cerniq/cerniq   # once the tap is published
cerniq doctor                        # connectivity + clock skew + JWKS reachability
```

---

## 4. First verify in ~10 minutes (TypeScript)

The aha moment is a relying party getting `{ valid: true, trustScore: … }`.

```ts
import { Cerniq, generateKeypair, signAgentToken } from '@cerniq/sdk';

const cerniq = new Cerniq({ apiKey: process.env.CERNIQ_API_KEY, baseUrl: 'http://localhost:3000' });

// 1. Agent identity — private key never leaves this process
const { publicKey, privateKey } = await generateKeypair();
const agent = await cerniq.agents.register({ publicKey, runtime: 'CUSTOM', label: 'my-agent' });

// 2. A scoped, time-bounded, revocable policy
const policy = await cerniq.policies.create(agent.agentId, {
  label: 'commerce',
  scopes: [{ category: 'commerce', spendLimit: { currency: 'USD', maxPerTransaction: 100 } }],
  expiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
});

// 3. Sign a per-request token (short TTL)
const token = await signAgentToken(privateKey, agent.agentId, policy.policyId, {
  action: 'commerce.purchase',
  amount: 49,
  currency: 'USD',
  merchantDomain: 'example.com',
});

// 4. The relying party verifies (with the VERIFY-ONLY key in production)
const verifier = new Cerniq({
  apiKey: process.env.CERNIQ_VERIFY_KEY,
  baseUrl: 'http://localhost:3000',
});
const result = await verifier.verify(token, {
  action: 'commerce.purchase',
  amount: 49,
  currency: 'USD',
  merchantDomain: 'example.com',
});
console.log(result.valid, result.denialReason ?? 'approved');
```

Runnable version: [`examples/node-quickstart`](../examples/node-quickstart).
Python mirror: [`packages/sdk-py`](../packages/sdk-py).

---

## 5. The relying-party side (offline verify)

A merchant/service decides whether to honor an agent's request. It does **not**
need the management key or a round-trip per call — `@cerniq/verifier-rp` verifies
tokens offline against the JWKS, with a replay cache and revocation checks, and
ships adapters for Express / Fastify / Hono / edge runtimes.

```ts
import { CerniqVerifier } from '@cerniq/verifier-rp';
// verify tokens at your edge, offline, against /.well-known/audit-signing-key
```

See [`examples/relying-party-verifier`](../examples/relying-party-verifier).

---

## 6. MCP integration (gate agent tool calls)

Put a verify gate in front of every MCP tool call. `@cerniq/mcp-server` exposes
`cerniq.verify` (and friends) to an MCP host like Claude Desktop:

```jsonc
// claude_desktop_config.json
{
  "mcpServers": {
    "cerniq": { "command": "cerniq-mcp", "env": { "CERNIQ_VERIFY_KEY": "cerniq_vk_…" } },
  },
}
```

Walkthrough: [`examples/ai-platform-tool-call`](../examples/ai-platform-tool-call).

---

## 7. Operate it

| Surface            | How                                                                                                              | State                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------- |
| **Dashboard**      | agents, policies, audit, keys, MCP servers                                                                       | code-green; gated on Auth0 |
| **CLI** (`cerniq`) | `login`, `agents`, `policy`, `verify`, `events tail`, `doctor`                                                   | Go binary; releases-gated  |
| **Discovery**      | `GET /.well-known/pricing.json`, `/.well-known/audit-signing-key`                                                | live on any running API    |
| **Trust explain**  | `GET /v1/agents/:id/trust/explain` · SDK `agents.explainTrust(id)` — band context + drivers + weights provenance | code-green                 |
| **Docs site**      | `cerniq.io` (live)                                                                                               | live                       |

---

## 8. Cooperative / federation access

Running CERNIQ for a group of member organisations? Start at
[`COOP_ADOPTION.md`](COOP_ADOPTION.md) (topologies, per-member onboarding,
governance) and the runnable [Puerto Rico demo](demos/PUERTO_RICO.md). Each
member is an isolated principal; the co-op admin issues each member its own keys.

---

## 9. Where to go next

| You want to…                | Go to                                                 |
| --------------------------- | ----------------------------------------------------- |
| See it work in 10 minutes   | `examples/node-quickstart`                            |
| Verify on the merchant side | `examples/relying-party-verifier`                     |
| Gate MCP tool calls         | `examples/ai-platform-tool-call`                      |
| Run a cooperative           | `docs/COOP_ADOPTION.md` + `docs/demos/PUERTO_RICO.md` |
| Ship to production          | `LAUNCH.md` + `docs/RELEASE_WAVE_01.md`               |
| Understand the architecture | `docs/ARCHITECTURE.md`, `docs/SECURITY.md`            |

---

_CERNIQ · Access & Use · 2026-07-23_
