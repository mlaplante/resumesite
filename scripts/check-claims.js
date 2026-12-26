#!/usr/bin/env node

/**
 * Lists the doubtful technical claims in one blog post and, with --fix, looks
 * them up and proposes corrections.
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
 * costs money: one request for the list, and several more with --fix, which
 * starts no new look-up once the draft has cost CLAIMS_BUDGET_USD (default 1,
 * 0 for no look-ups).
 * ANTHROPIC_POST_EFFORT sets how hard the model works (see lib/anthropic.js),
 * and CLAIMS_LOOKUP_MODEL picks another model for the look-ups alone.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { MODELS, createGenerate, createSend } from './lib/anthropic.js';
import { checkClaims, renderFailure } from './lib/claims-check.js';
import { hashPost } from './lib/claims-fix.js';
import { DEFAULT_BUDGET_USD, correctClaims } from './lib/claims-lookup.js';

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
const check = failure
  ? { claims: [], failure, report: renderFailure(failure) }
  : await checkClaims({ post, generate, today, calls });

if (values.fix) {
  const save = (more) => writeFileSync(values.fix, JSON.stringify({ sha256: post ? hashPost(post) : '', dropped: check.dropped, failure: check.failure, calls, ...more }, null, 2));
  // Saved before the look-up too, so the list survives if the job is cut off.
  save({ claims: check.claims, note: "The look-up didn't finish." });
  if (check.claims.length > 0) {
    const limit = parseFloat(process.env.CLAIMS_BUDGET_USD);
    const budget = Number.isFinite(limit) ? limit : DEFAULT_BUDGET_USD;
    const first = process.env.CLAIMS_LOOKUP_MODEL || MODELS[0];
    const models = [first, ...MODELS.filter((m) => m !== first && m !== MODELS[0])];
    save(await correctClaims({ post, claims: check.claims, send: createSend(), generate, models, today, calls, budget }));
  }
} else if (reportPath) {
  writeFileSync(reportPath, check.report);
} else {
  console.log(check.report);
}
