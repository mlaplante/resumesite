#!/usr/bin/env node

/**
 * Lists the doubtful technical claims in one blog post.
 *
 * The daily draft workflow runs this on each new draft and posts the result as
 * a comment on the draft's pull request. It never edits the post and always
 * exits 0, so it can't hold a draft back.
 *
 * Usage:
 *   node scripts/check-claims.js blog-src/src/content/posts/<post>.md [report.md]
 *
 * Without a second argument the report is printed. Each run makes one paid
 * request on ANTHROPIC_API_KEY, or a second one if the first model fails.
 * ANTHROPIC_POST_EFFORT sets how hard the model works (see lib/anthropic.js).
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createGenerate } from './lib/anthropic.js';
import { checkClaims, renderFailure } from './lib/claims-check.js';

const [postPath, reportPath] = process.argv.slice(2);

async function run() {
  if (!postPath) return renderFailure('no post was given');
  let post;
  try {
    post = readFileSync(postPath, 'utf8');
  } catch (err) {
    return renderFailure(`could not read the post (${err.code})`);
  }
  if (!process.env.ANTHROPIC_API_KEY) return renderFailure('ANTHROPIC_API_KEY is not set');

  const calls = [];
  const generate = createGenerate({ onMessage: (model, { usage }) => calls.push({ model, usage }) });
  const today = new Date().toISOString().slice(0, 10);
  const { report } = await checkClaims({ post, generate, today, calls });
  return report;
}

const report = await run();
if (reportPath) writeFileSync(reportPath, report);
else console.log(report);
