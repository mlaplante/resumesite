#!/usr/bin/env node

/**
 * Applies the corrections that check-claims.js --fix proposed to one new draft,
 * and writes the pull request comment.
 *
 * Needs no packages and no API key: the workflow job that runs it can push to
 * the repo, so it does nothing but check and apply. The caller has to make sure
 * that the post isn't published yet.
 *
 * Usage:
 *   node scripts/apply-claims.js handover.json <post>.md            edit the post
 *   node scripts/apply-claims.js handover.json <post>.md comment.md write the comment
 *
 * For the comment, DRAFT_SHA is the first draft's commit to read the post from.
 * COMMIT_SHA and COMMIT_URL are set when the corrections were pushed, and
 * PUSH_PROBLEM says why when they weren't.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { DRAFT_PATH, applyCorrections, renderOutcome } from './lib/claims-fix.js';

const [handoverPath, postPath, commentPath] = process.argv.slice(2);
if (!DRAFT_PATH.test(postPath ?? '')) throw new Error(`Not a blog post path: ${postPath}`);

const handover = JSON.parse(readFileSync(handoverPath, 'utf8'));

if (commentPath) {
  const { DRAFT_SHA, COMMIT_SHA, COMMIT_URL, PUSH_PROBLEM } = process.env;
  const post = execFileSync('git', ['show', `${DRAFT_SHA}:${postPath}`], { encoding: 'utf8' });
  const applied = applyCorrections({ post, handover });
  const commit = COMMIT_SHA ? { sha: COMMIT_SHA, url: COMMIT_URL } : undefined;
  writeFileSync(commentPath, renderOutcome({ handover, ...applied, commit, problem: PUSH_PROBLEM || undefined }));
} else {
  const { post, claims, changed } = applyCorrections({ post: readFileSync(postPath, 'utf8'), handover });
  if (changed) writeFileSync(postPath, post);
  const corrected = claims.filter((c) => c.outcome === 'corrected').length;
  console.log(`${corrected} of ${claims.length} claims corrected.`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\ncorrected=${corrected}\n`);
}
