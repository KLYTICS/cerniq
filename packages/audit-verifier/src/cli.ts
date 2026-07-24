#!/usr/bin/env node
// CERNIQ audit-verifier CLI.
//
//   cerniq-audit-verify verify <export.ndjson> [options]
//   cerniq-audit-verify verify-threshold <seal-bundle.json> [--json]
//
// `verify-threshold` verifies an M-of-N quorum seal (ADR-0016) offline: the
// bundle carries the cosigned audit root, the threshold policy, the cosigner
// public keys, and the collected cosignatures. Exit 0 iff quorum is met.
//
// Options:
//   --jwks <url>           Fetch JWKS from URL (HTTPS).
//   --jwks-file <path>     Read JWKS from a local file (airgapped path).
//   --no-fail-fast         Walk every row even after a break; report all.
//   --max-row-detail <n>   Cap the per-row detail in JSON output (default 100).
//   --json                 Emit machine-readable JSON to stdout.
//
// Exit codes:
//   0  chain intact
//   1  chain break detected (signature or link mismatch)
//   2  argument / IO error
//
// Examples:
//   cerniq-audit-verify verify ./export.ndjson \
//     --jwks https://api.cerniq.io/.well-known/audit-signing-key
//
//   cerniq-audit-verify verify ./export.ndjson \
//     --jwks-file ./cerniq-audit-jwks.json --json > report.json

import { readFile } from 'node:fs/promises';
import { argv, exit, stdout, stderr } from 'node:process';

import { verifyChain } from './chain.js';
import { loadJwksFromFile, loadJwksFromUrl } from './jwks.js';
import { verifyThresholdBundle } from './threshold.js';
import type { ChainReport } from './types.js';

import { parseAuditNdjson } from './index.js';

interface CliArgs {
  command: 'verify';
  ndjsonPath: string;
  jwksUrl: string | undefined;
  jwksFile: string | undefined;
  failFast: boolean;
  maxRowDetail: number;
  json: boolean;
}

function parseArgs(input: string[]): CliArgs {
  if (input[0] !== 'verify') {
    fail('first argument must be "verify"', 2);
  }
  const ndjsonPath = input[1];
  if (!ndjsonPath || ndjsonPath.startsWith('--')) {
    fail('missing NDJSON path: cerniq-audit-verify verify <path>', 2);
  }
  const get = (flag: string): string | undefined => {
    const idx = input.indexOf(flag);
    if (idx === -1 || idx === input.length - 1) return undefined;
    return input[idx + 1];
  };
  const args: CliArgs = {
    command: 'verify',
    ndjsonPath,
    jwksUrl: get('--jwks'),
    jwksFile: get('--jwks-file'),
    failFast: !input.includes('--no-fail-fast'),
    maxRowDetail: Number(get('--max-row-detail') ?? '100'),
    json: input.includes('--json'),
  };
  if (!args.jwksUrl && !args.jwksFile) {
    fail('one of --jwks <url> or --jwks-file <path> is required', 2);
  }
  if (args.jwksUrl && args.jwksFile) {
    fail('use --jwks OR --jwks-file, not both', 2);
  }
  if (!Number.isInteger(args.maxRowDetail) || args.maxRowDetail < 0) {
    fail(`--max-row-detail must be a non-negative integer, got "${get('--max-row-detail')}"`, 2);
  }
  return args;
}

async function runThreshold(input: string[]): Promise<number> {
  const bundlePath = input[1];
  if (!bundlePath || bundlePath.startsWith('--')) {
    fail('missing bundle path: cerniq-audit-verify verify-threshold <bundle.json>', 2);
  }
  const json = await readFile(bundlePath, 'utf8');
  const result = await verifyThresholdBundle(json);
  const asJson = input.includes('--json');
  if (asJson) {
    stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    const tag = result.quorumMet ? '✓ QUORUM MET' : '✗ QUORUM NOT MET';
    stdout.write(`CERNIQ audit threshold seal — ${tag}\n`);
    stdout.write('─'.repeat(60) + '\n');
    stdout.write(`threshold     : ${result.threshold}\n`);
    stdout.write(
      `valid signers : ${result.validSigners.length} (${result.validSigners.join(', ') || 'none'})\n`,
    );
    if (result.rejected.length > 0) {
      stdout.write(`rejected      :\n`);
      for (const r of result.rejected) {
        stdout.write(`  • ${r.cosignerId}: ${r.reason}\n`);
      }
    }
  }
  return result.quorumMet ? 0 : 1;
}

async function main(): Promise<number> {
  const raw = argv.slice(2);
  if (raw[0] === 'verify-threshold') {
    return runThreshold(raw);
  }
  const args = parseArgs(raw);

  let jwks;
  if (args.jwksFile) {
    jwks = await loadJwksFromFile(args.jwksFile);
  } else if (args.jwksUrl) {
    jwks = await loadJwksFromUrl(args.jwksUrl);
  } else {
    fail('one of --jwks <url> or --jwks-file <path> is required', 2);
  }

  const ndjson = await readFile(args.ndjsonPath, 'utf8');
  const rows = parseAuditNdjson(ndjson);

  const report = await verifyChain(rows, {
    jwks,
    failFast: args.failFast,
    maxRowDetail: args.maxRowDetail,
  });

  if (args.json) {
    stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    printHumanReport(report);
  }
  return report.valid ? 0 : 1;
}

function printHumanReport(report: ChainReport): void {
  const tag = report.valid ? '✓ INTACT' : '✗ BROKEN';
  stdout.write(`CERNIQ audit chain — ${tag}\n`);
  stdout.write('─'.repeat(60) + '\n');
  stdout.write(`rows verified : ${report.totalRows}\n`);
  stdout.write(`signing keys  : ${report.signingKeys.join(', ') || '(none)'}\n`);
  stdout.write(`rotation events: ${report.rotationEvents.length}\n`);
  for (const r of report.rotationEvents) {
    stdout.write(`  • atIndex=${r.atIndex}  ${r.fromKid} → ${r.toKid}\n`);
  }
  stdout.write(`duration      : ${report.durationMs}ms\n`);
  if (report.firstBreak) {
    stdout.write('\n');
    stdout.write(`first break   : row ${report.firstBreak.index} (${report.firstBreak.eventId})\n`);
    stdout.write(`  kid         : ${report.firstBreak.signingKeyId}\n`);
    stdout.write(`  signature   : ${report.firstBreak.signatureValid ? 'ok' : 'INVALID'}\n`);
    stdout.write(`  chain link  : ${report.firstBreak.chainLinkValid ? 'ok' : 'INVALID'}\n`);
    stdout.write(`  reason      : ${report.firstBreak.reason ?? '(none)'}\n`);
  }
}

function fail(msg: string, code: number): never {
  stderr.write(`cerniq-audit-verify: ${msg}\n`);
  exit(code);
}

main()
  .then((code) => exit(code))
  .catch((err: unknown) => {
    stderr.write(
      `cerniq-audit-verify: fatal — ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
    );
    exit(2);
  });
