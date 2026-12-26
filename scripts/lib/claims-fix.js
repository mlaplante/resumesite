/**
 * Decides which corrections may go into a blog draft, applies them, and writes
 * the pull request comment that explains them.
 *
 * No model runs here and nothing is imported from npm. The workflow job that
 * can push to the repo runs only this code, and it treats the corrections it is
 * handed as untrusted: they were written by a model that read web pages.
 */

import { createHash } from 'node:crypto';
import { SEVERITIES, codeSpan, costNote, findLine, plain, renderFailure, renderReport } from './claims-check.js';

export const MAX_EDIT_CHARS = 4000;
const MAX_LENGTH_CHANGE = 0.25;

// New posts only, by the name scripts/lib/blog-post.js gives them.
export const DRAFT_PATH = /^blog-src\/src\/content\/posts\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/;

export const hashPost = (post) => createHash('sha256').update(post).digest('hex');

// Offset of the first character after the frontmatter. Titles, dates, slugs and
// tags are never corrected automatically.
function bodyStart(post) {
  const match = /^---\n[\s\S]*?\n---\n/.exec(post);
  return match ? match[0].length : 0;
}

const URLS = /https?:\/\/[^\s)\]"'`<>]+/gi;
const LINK_TARGETS = /\]\(([^)\s]*)/g;
// Bare web addresses, as in `curl example.com/x`. Endings that are also file
// extensions or method names (.sh, .py, .me) are left out on purpose.
const HOSTS = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|xyz|top|ru|cn|info|biz|site|online|cloud)\b/gi;
const ACTIVE_HTML = /<\s*(?:script|iframe|img|object|embed|form|style|link|meta|base|svg|video|audio|a)\b|<[^>]*\son\w+\s*=/gi;
// Control characters, zero-width characters and text-direction overrides.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
const FENCE = /^\s*(?:```|~~~)/gm;

const count = (text, pattern) => (text.match(pattern) ?? []).length;
const found = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1] ?? m[0]);

/**
 * Turns edits into ranges of the original post, or says why they can't go in.
 * `taken` is the ranges other corrections already use.
 */
export function placeEdits(post, edits, taken = []) {
  const start = bodyStart(post);
  const ranges = [];
  const no = (reason) => ({ ok: false, reason });
  if (!Array.isArray(edits) || edits.length === 0) return no('there was no edit to make');

  for (const edit of edits) {
    const { find, replace } = edit ?? {};
    if (typeof find !== 'string' || typeof replace !== 'string' || !find.trim()) return no('an edit was incomplete');
    if (find === replace) return no('an edit changed nothing');
    if (find.length > MAX_EDIT_CHARS || replace.length > MAX_EDIT_CHARS) return no('an edit was too long');

    const at = post.indexOf(find);
    if (at === -1) return no('the text to replace is not in the draft word for word');
    if (post.indexOf(find, at + 1) !== -1) return no('the text to replace appears more than once in the draft');
    if (at < start) return no('it would change the title or other details at the top of the post');

    if (HIDDEN.test(replace)) return no('the new text has hidden characters');
    if ([URLS, LINK_TARGETS, HOSTS].some((p) => found(replace, p).some((address) => !post.includes(address)))) {
      return no('the new text has a web address that was not in the draft');
    }
    if (count(replace, ACTIVE_HTML) > count(find, ACTIVE_HTML)) return no('the new text adds HTML');
    if (count(replace, FENCE) !== count(find, FENCE)) return no('it would open or close a code block');

    const range = { start: at, end: at + find.length, replace };
    if ([...taken, ...ranges].some((r) => range.start < r.end && r.start < range.end)) {
      return no('it overlaps another correction');
    }
    ranges.push(range);
  }
  return { ok: true, ranges };
}

export function applyRanges(post, ranges) {
  return [...ranges]
    .sort((a, b) => b.start - a.start)
    .reduce((text, r) => text.slice(0, r.start) + r.replace + text.slice(r.end), post);
}

const isText = (value) => typeof value === 'string';
const list = (value) => (Array.isArray(value) ? value : []);

// Rebuilds a claim from the hand-over file, so nothing unexpected gets through.
function readClaim(raw) {
  const claim = {};
  for (const key of ['quote', 'problem', 'check', 'explanation', 'blocked']) claim[key] = isText(raw?.[key]) ? raw[key] : '';
  claim.severity = SEVERITIES.includes(raw?.severity) ? raw.severity : 'unsure';
  claim.outcome = ['corrected', 'right'].includes(raw?.outcome) ? raw.outcome : 'open';
  claim.round = raw?.round === 2 ? 2 : 1;
  claim.sources = list(raw?.sources).filter((s) => isText(s?.url) && isText(s?.quote));
  claim.edits = list(raw?.edits).filter((e) => isText(e?.find) && isText(e?.replace));
  return claim;
}

// Usage figures for the cost note, with anything that isn't a figure dropped.
function readCalls(raw) {
  const figure = (value) => (Number.isFinite(value) && value >= 0 ? value : 0);
  return list(raw)
    .filter((c) => isText(c?.model) && /^[a-z0-9.-]{1,60}$/i.test(c.model))
    .map(({ model, usage }) => ({
      model,
      usage: {
        input_tokens: figure(usage?.input_tokens),
        output_tokens: figure(usage?.output_tokens),
        cache_creation_input_tokens: figure(usage?.cache_creation_input_tokens),
        cache_read_input_tokens: figure(usage?.cache_read_input_tokens),
        server_tool_use: { web_search_requests: figure(usage?.server_tool_use?.web_search_requests) },
      },
    }));
}

// Whether an edit puts back text that an earlier round replaced.
const undoes = (edit, earlier) =>
  earlier.some((e) => e.find.trim().length > 20 && edit.replace.includes(e.find.trim()) && !edit.find.includes(e.find.trim()));

/**
 * Applies a hand-over file to the first draft, one round after the other: a
 * later round's edits were written against the text the earlier one left.
 * Every edit is checked again here, whatever the job that wrote the file said.
 */
export function applyCorrections({ post: draft, handover }) {
  const claims = list(handover?.claims).map(readClaim);
  const reopen = (claim, reason) => Object.assign(claim, { outcome: 'open', blocked: reason });
  const correctedIn = (round) => claims.filter((c) => c.round === round && c.outcome === 'corrected');
  const earlier = [];
  let post = draft;

  for (const round of [...new Set(claims.map((c) => c.round))].sort((a, b) => a - b)) {
    const ranges = [];
    for (const claim of correctedIn(round)) {
      const placed = placeEdits(post, claim.edits, ranges);
      if (handover.sha256 !== hashPost(draft)) reopen(claim, 'the draft changed after it was checked');
      else if (claim.sources.length === 0) reopen(claim, 'no source was given');
      else if (!placed.ok) reopen(claim, placed.reason);
      else if (claim.edits.some((e) => undoes(e, earlier))) reopen(claim, 'it would undo a correction from the first round');
      else ranges.push(...placed.ranges);
    }
    const next = applyRanges(post, ranges);
    if (Math.abs(next.length - draft.length) > draft.length * MAX_LENGTH_CHANGE) {
      correctedIn(round).forEach((c) => reopen(c, 'together the corrections changed too much of the post'));
      continue;
    }
    earlier.push(...correctedIn(round).flatMap((c) => c.edits));
    post = next;
  }
  for (const claim of claims) claim.line = lineIn(post, claim);
  return { post, claims, changed: post !== draft };
}

// Where a claim stands in the post as it now reads, or 0.
function lineIn(post, { outcome, quote, edits }) {
  if (outcome !== 'corrected') return findLine(post, quote);
  const text = edits[0].replace.split('\n').find((l) => l.trim());
  return text ? findLine(post, text) : 0;
}

// ---------------------------------------------------------------------------
// The comment

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// A source is the one link a comment may carry. It is rebuilt from its parsed
// parts, so it can't close the Markdown around it or show a different address.
export function sourceLink(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const href = `${url.origin}${url.pathname}${url.search}`.replace(/[()<>[\]\\|`*_~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  if (href.length > 500) return '';
  const path = url.pathname === '/' ? '' : url.pathname;
  return `[${plain(`${url.hostname}${path}`, 80)}](${href})`;
}

function sourceLines(claim) {
  return claim.sources
    .slice(0, 3)
    .map((s) => ({ link: sourceLink(s.url), quote: s.quote }))
    .filter((s) => s.link)
    .map((s) => `\n  Source: ${s.link} says "${plain(s.quote, 300)}"`)
    .join('');
}

// Text that was proposed but not applied, in a fence longer than any inside it.
function suggestion(claim) {
  return claim.edits
    .slice(0, 3)
    .map(({ find, replace }) => {
      const lines = (sign, text) => text.split('\n').map((l) => `${sign} ${l}`).join('\n');
      const body = `${lines('-', find)}\n${lines('+', replace)}`.replace(new RegExp(HIDDEN, 'g'), '');
      if (body.length > 2500) return '';
      const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
      const fence = '`'.repeat(longest + 1);
      return `\n\n  ${fence}diff\n  ${body.split('\n').join('\n  ')}\n  ${fence}`;
    })
    .join('');
}

const where = (claim) => `${claim.line ? `**Line ${claim.line}:** ` : ''}${codeSpan(claim.quote)}`;

function openItem(claim, withSuggestion) {
  const lines = [`- [ ] ${where(claim)}`, `  ${plain(claim.problem)}`];
  if (claim.explanation) lines.push(`  What the look-up found: ${plain(claim.explanation, 600)}`);
  lines.push(`  Not changed: ${plain((claim.blocked || 'no source settled it').replace(/[.\s]+$/, ''), 300)}.${claim.check ? ` Check: ${plain(claim.check, 160)}` : ''}`);
  const text = lines.join('\n') + sourceLines(claim);
  const change = withSuggestion ? suggestion(claim) : '';
  return change ? `${text}\n\n  Suggested, not applied:${change}` : text;
}

const settledItem = (claim) => `- ${where(claim)}\n  ${plain(claim.explanation || claim.problem, 600)}${sourceLines(claim)}`;

const FOOTER =
  'A correction goes in only when the page it cites was opened, the quoted words are on that page, and a separate review of the fix agrees. ' +
  'It can still be wrong or miss other errors, so read the changed lines before you merge.';

// GitHub refuses comments over 65,536 characters.
const MAX_COMMENT = 60_000;

/**
 * The pull request comment. `commit` is { sha, url } once the corrections are
 * pushed. Without it, claims marked corrected are shown as suggestions, with
 * `problem` as the reason. `post` is the draft with the corrections applied.
 */
export function renderOutcome({ handover, claims, post, commit, problem = 'the corrections could not be pushed' }) {
  const calls = readCalls(handover?.calls);
  const dropped = Number.isInteger(handover?.dropped) ? handover.dropped : 0;
  if (isText(handover?.failure) && handover.failure) return renderFailure(handover.failure, calls);
  if (claims.length === 0) return renderReport({ claims, dropped, calls });

  const shown = commit ? claims : claims.map((c) => (c.outcome === 'corrected' ? { ...c, outcome: 'open', blocked: problem } : c));
  const group = (outcome) => shown.filter((c) => c.outcome === outcome);
  const [open, corrected, right] = ['open', 'corrected', 'right'].map(group);
  const [first, second] = [1, 2].map((round) => corrected.filter((c) => c.round === round));

  const summary = [
    corrected.length ? `${corrected.length} corrected` : '',
    right.length ? `${right.length} right as written` : '',
    open.length ? `${open.length} for you to settle` : '',
  ].filter(Boolean).join(', ');

  const status = [
    corrected.length
      ? `The corrections are already in this pull request, in [${commit.sha.slice(0, 7)}](${commit.url}). Line numbers are for the post as it now stands.`
      : 'Nothing in the post was changed.',
  ];
  // Said only when the second read saw exactly the text that is in the pull request.
  const unchangedSince = handover?.clean === true && handover.finalSha256 === hashPost(post) && (commit || !claims.some((c) => c.outcome === 'corrected'));
  if (unchangedSince) status.push('A second read of the whole post found nothing new.');
  if (second.length) {
    status.push(`Two rounds is the limit, so nothing has checked the post again since the ${second.length === 1 ? 'last correction' : `last ${second.length} corrections`}.`);
  }

  const build = (withSuggestions) => {
    const parts = [`## Claims check: ${summary}`, status.join(' ')];
    for (const note of list(handover?.notes).filter(isText).slice(0, 4)) parts.push(`**${plain(note, 300)}**`);
    if (open.length) parts.push('### For you to settle', open.map((c) => openItem(c, withSuggestions)).join('\n'));
    if (second.length) parts.push('### Corrected in the second round, not checked again', second.map(settledItem).join('\n'));
    if (first.length) parts.push('### Corrected', first.map(settledItem).join('\n'));
    if (right.length) parts.push('### Right as written', right.map(settledItem).join('\n'));
    if (dropped > 0) {
      parts.push(`${plural(dropped, 'more claim was', 'more claims were')} left out, because the list was full or the quote isn't in the post.`);
    }
    parts.push([FOOTER, costNote(calls)].filter(Boolean).join(' '));
    return `${parts.join('\n\n')}\n`;
  };
  const full = build(true);
  return full.length <= MAX_COMMENT ? full : build(false).slice(0, MAX_COMMENT);
}
