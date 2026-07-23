#!/usr/bin/env -S node --import=tsx
/**
 * coop-quote.ts — cooperative pooled-billing quote CLI.
 *
 * Prints, for a set of member principals, what a cooperative pays this month
 * with a shared pooled meter vs. what the same members would pay buying the
 * tier individually — the treasurer's number for the co-op pitch.
 *
 * This is a thin CLI over the CANONICAL, TESTED economics in
 * `apps/api/src/modules/billing/coop.ts` (ADR-0015) — no billing math is
 * reimplemented here, so the demo number and the platform number can never
 * drift. See `apps/api/src/modules/billing/coop.spec.ts` for the proofs
 * (notably that pooling savings are always ≥ 0).
 *
 * Usage:
 *   pnpm --filter @cerniq/api run coop:quote -- --preset puerto-rico
 *   pnpm --filter @cerniq/api run coop:quote -- --tier DEVELOPER --members 92000,61000,38000
 *   pnpm --filter @cerniq/api run coop:quote -- --preset puerto-rico --json
 *
 * Flags:
 *   --preset <name>     load a built-in federation fixture (currently: puerto-rico)
 *   --tier <TIER>       base tier every seat subscribes to (DEVELOPER | GROWTH)
 *   --members <list>    comma-separated monthly verify counts, one per member
 *   --dues <cents>      optional per-member admin dues in USD cents (default 0)
 *   --json              emit machine-readable JSON instead of the table
 *
 * No database, no API, no network — pure functions over the public tier table.
 */

import type { PlanTier } from '@prisma/client';

import {
  coopQuote,
  coopSavingsVsIndividual,
  isCoopBaseTier,
  type CoopQuoteInput,
} from '../src/modules/billing/coop';
import { getPlan } from '../src/modules/billing/plans';

interface Member {
  name: string;
  location: string;
  verifies: number;
}

interface Federation {
  label: string;
  subtitle: string;
  tier: PlanTier;
  duesPerMemberCents: number;
  members: Member[];
}

/**
 * Puerto Rico cooperative-federation fixture. The members are illustrative
 * *cooperativas de ahorro y crédito* (credit unions) of the kind COSSEC
 * supervises — descriptive, generic names, not an endorsement by any real
 * cooperativa. Verify volumes are chosen so idle quota in the smaller
 * cooperativas absorbs the spikes in San Juan and Bayamón — the exact
 * inefficiency the pooled meter removes.
 */
const PRESETS: Record<string, Federation> = {
  'puerto-rico': {
    label: 'Federación de Cooperativas de Puerto Rico (demo)',
    subtitle: 'Six cooperativas de ahorro y crédito sharing one CERNIQ · COSSEC-supervised',
    tier: 'DEVELOPER',
    duesPerMemberCents: 0,
    members: [
      { name: 'Coop. A/C de San Juan', location: 'San Juan', verifies: 92_000 },
      { name: 'Coop. A/C de Bayamón', location: 'Bayamón', verifies: 61_000 },
      { name: 'Coop. A/C de Ponce', location: 'Ponce', verifies: 38_000 },
      { name: 'Coop. A/C de Caguas', location: 'Caguas', verifies: 21_000 },
      { name: 'Coop. A/C de Mayagüez', location: 'Mayagüez', verifies: 14_000 },
      { name: 'Coop. A/C de Arecibo', location: 'Arecibo', verifies: 9_000 },
    ],
  },
};

function parseArgs(argv: string[]): {
  preset?: string;
  tier?: string;
  members?: number[];
  dues?: number;
  json: boolean;
} {
  const out: { preset?: string; tier?: string; members?: number[]; dues?: number; json: boolean } =
    {
      json: false,
    };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--preset') out.preset = argv[++i];
    else if (a === '--tier') out.tier = argv[++i];
    else if (a === '--dues') out.dues = Number(argv[++i]);
    else if (a === '--members')
      out.members = (argv[++i] ?? '').split(',').map((s) => Number(s.trim()));
  }
  return out;
}

function usd(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function n(x: number): string {
  return x.toLocaleString('en-US');
}

function resolveFederation(args: ReturnType<typeof parseArgs>): Federation {
  if (args.preset) {
    const preset = PRESETS[args.preset];
    if (!preset) {
      throw new Error(
        `unknown preset '${args.preset}'. Known presets: ${Object.keys(PRESETS).join(', ')}`,
      );
    }
    return preset;
  }
  if (!args.tier || !args.members || args.members.length === 0) {
    throw new Error('provide either --preset <name>, or --tier <TIER> and --members <list>');
  }
  const tier = args.tier.toUpperCase() as PlanTier;
  if (!isCoopBaseTier(tier)) {
    throw new Error(
      `--tier must be a cooperative base tier (DEVELOPER or GROWTH), got ${args.tier}`,
    );
  }
  return {
    label: 'Cooperative (ad-hoc)',
    subtitle: `${args.members.length} members on ${tier}`,
    tier,
    duesPerMemberCents: args.dues ?? 0,
    members: args.members.map((v, i) => ({ name: `Member ${i + 1}`, location: '—', verifies: v })),
  };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const fed = resolveFederation(args);

  const input: CoopQuoteInput = {
    tier: fed.tier,
    memberVerifies: fed.members.map((m) => m.verifies),
    duesPerMemberCents: fed.duesPerMemberCents,
  };

  const quote = coopQuote(input);
  const savings = coopSavingsVsIndividual(input);
  const plan = getPlan(fed.tier);

  if (args.json) {
    process.stdout.write(
      JSON.stringify(
        {
          federation: fed.label,
          tier: fed.tier,
          quote,
          savings,
          plan: { displayName: plan.displayName },
        },
        null,
        2,
      ) + '\n',
    );
    return;
  }

  const bar = '─'.repeat(72);
  const lines: string[] = [];
  lines.push('');
  lines.push(`  ${fed.label}`);
  lines.push(`  ${fed.subtitle}`);
  lines.push(
    `  Base tier: ${plan.displayName} ($${(plan.monthlyPriceCents ?? 0) / 100}/seat · ${n(plan.monthlyVerifyQuota)} verifies/seat/mo)`,
  );
  lines.push(`  ${bar}`);
  lines.push(
    `  ${'Cooperativa'.padEnd(30)}${'Location'.padEnd(14)}${'Verifies'.padStart(12)}${'Own quota'.padStart(14)}`,
  );
  lines.push(`  ${bar}`);
  for (const m of fed.members) {
    const over = m.verifies > plan.monthlyVerifyQuota ? '  over' : '';
    lines.push(
      `  ${m.name.padEnd(30)}${m.location.padEnd(14)}${n(m.verifies).padStart(12)}${(m.verifies > plan.monthlyVerifyQuota ? 'exceeded' : 'within').padStart(14)}${over}`,
    );
  }
  lines.push(`  ${bar}`);
  lines.push(`  ${'Total verifies'.padEnd(44)}${n(quote.totalVerifies).padStart(12)}`);
  lines.push(
    `  ${'Pooled quota (seats × per-seat quota)'.padEnd(44)}${n(quote.pooledQuota).padStart(12)}`,
  );
  lines.push('');
  lines.push(
    `  Base subscription  ${fed.members.length} seats × ${usd(plan.monthlyPriceCents ?? 0)}   = ${usd(quote.baseSubscriptionCents)}`,
  );
  if (quote.duesCents > 0) {
    lines.push(
      `  Admin dues         ${fed.members.length} × ${usd(fed.duesPerMemberCents)}          = ${usd(quote.duesCents)}`,
    );
  }
  lines.push(
    `  Pooled overage     ${n(quote.overageVerifies)} verifies             = ${usd(quote.overageCents ?? 0)}`,
  );
  lines.push(`  ${bar}`);
  lines.push('');
  lines.push('  BUY INDIVIDUALLY vs. POOL ON THE CO-OP');
  lines.push(
    `    Bought individually (each pays its own overage)   ${usd(savings.individualTotalCents)}`,
  );
  lines.push(
    `    Pooled on the cooperative                          ${usd(savings.cooperativeTotalCents)}`,
  );
  lines.push(
    `    ── Saved this month ────────────────────────────── ${usd(savings.savedCents)}  (${(savings.savedFraction * 100).toFixed(1)}%)`,
  );
  lines.push(`    Overage absorbed by idle quota: ${n(savings.overageAvoidedVerifies)} verifies`);
  lines.push('');
  lines.push('  Pooling savings are provably ≥ 0 (ADR-0015): the base subscription is');
  lines.push('  identical either way, so every dollar saved is overage the pool absorbed.');
  lines.push('  Canonical math + tests: apps/api/src/modules/billing/coop.ts');
  lines.push('');
  process.stdout.write(lines.join('\n') + '\n');
}

main();
