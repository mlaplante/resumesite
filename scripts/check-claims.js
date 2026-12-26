#!/usr/bin/env node

/**
 * Lists the doubtful technical claims in one blog post and, with --fix, looks
 * them up, proposes corrections and reads the result once more.
 *
 * The daily draft workflow runs this with --fix on each new draft. It never
 * edits the post: --fix writes a hand-over file, and scripts/apply-claims.js
 * applies it in a separate job. It always exits 0, so it can't hold a draft back.
 *
 * Usage:
 *   node scripts/check-claims.js <post>.md [report.md]
 *   node scripts/check-claims.js <post>.md --fix handover.json
 *
 * Without a report path the report is printed. Runs on ANTHROPIC_API_KEY and
 * costs money: one request for the list. --fix makes several, in at most two
 * rounds (lib/claims-rounds.js), and starts no new step once the draft has cost
 * CLAIMS_BUDGET_USD (default 2, 0 for no look-ups). The reads use the
 * generator's model (lib/anthropic.js) and the fixes CLAIMS_FIX_MODEL.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { MODELS, createGenerate, createSend } from './lib/anthropic.js';
import { checkClaims, renderFailure } from './lib/claims-check.js';
import { DEFAULT_BUDGET_USD, DEFAULT_FIX_MODEL } from './lib/claims-lookup.js';
import { checkAndCorrect } from './lib/claims-rounds.js';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { fix: { type: 'string' } } });
const [postPath, reportPath] = positionals;

function readPost() {
  if (!postPath) return { failure: 'no post was given' };
  if (!process.env.ANTHROPIC_API_KEY) return { failure: 'ANTHROPIC_API_KEY is not set' };
  try {
    return { post: readFileSync(postPath, 'utf8') };
  } catch (err) {
    return { failure: `could not read the post (${err.code})` };
  }
}

const calls = [];
const today = new Date().toISOString().slice(0, 10);
const generate = createGenerate({ onMessage: (model, { usage }) => calls.push({ model, usage }) });
const { post, failure } = readPost();

if (values.fix) {
  const save = (handover) => writeFileSync(values.fix, JSON.stringify(handover, null, 2));
  if (failure) {
    save({ failure });
  } else {
    const limit = parseFloat(process.env.CLAIMS_BUDGET_USD);
    const budget = Number.isFinite(limit) ? limit : DEFAULT_BUDGET_USD;
    // The fix model first, then the generator's fallback. Never its main model,
    // which costs twice as much.
    const lookupModels = [...new Set([process.env.CLAIMS_FIX_MODEL || DEFAULT_FIX_MODEL, ...MODELS.slice(1)])];
    await checkAndCorrect({ post, send: createSend(), generate, lookupModels, today, calls, budget, save });
  }
} else {
  const report = failure ? renderFailure(failure) : (await checkClaims({ post, generate, today, calls })).report;
  if (reportPath) writeFileSync(reportPath, report);
  else console.log(report);
}
