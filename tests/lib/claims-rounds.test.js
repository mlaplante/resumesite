import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { applyCorrections } from '../../scripts/lib/claims-fix.js';
import { checkAndCorrect } from '../../scripts/lib/claims-rounds.js';

const URL_ = 'https://docs.example.org/sshd';
const PAGE = 'The server listens on port 22 unless told otherwise. Protocol version one was removed in release 7.6 of the server.';
const POST = `---\ntitle: "SSH"\n---\n\nSSH listens on port 23.\n\nVersion one still works.\n\nKeys are better than passwords.\n${'Filler text to keep the edits small. '.repeat(10)}\n`;
const usage = { input_tokens: 10_000, output_tokens: 1_000 };
const flag = (quote) => ({ severity: 'wrong', quote, problem: 'Looks wrong.', check: 'docs' });
const fix = (find, replace, quote = 'The server listens on port 22 unless told otherwise.') => ({
  outcome: 'corrected', explanation: 'Fixed.', sources: [{ url: URL_, quote }], edits: [{ find, replace }],
});
const open = { outcome: 'open', explanation: 'No page.', sources: [], edits: [] };

// `reads` is what each full read of the post flags. `fixes` maps a quote to the
// result its look-up records.
function setUp(reads, fixes = {}) {
  const calls = [];
  const seen = [];
  const generate = vi.fn(async ({ user }) => {
    calls.push({ model: 'claude-opus-5-6', usage });
    if (user.includes('<corrections>')) {
      const ids = JSON.parse(user.split('<corrections>\n')[1].split('\n</corrections>')[0]).map((c) => c.id);
      return JSON.stringify({ verdicts: ids.map((id) => ({ id, supported: true, why: '' })) });
    }
    seen.push(user);
    const next = reads.shift();
    if (next instanceof Error) throw next;
    return JSON.stringify({ claims: next.map(flag) });
  });
  const send = vi.fn(async ({ messages }) => {
    if (messages.length > 1) return { stop_reason: 'end_turn', usage, content: [] };
    const claims = JSON.parse(messages[0].content.split('<claims>\n')[1].split('\n</claims>')[0]);
    return {
      stop_reason: 'tool_use', usage,
      content: [
        { type: 'web_fetch_tool_result', tool_use_id: 's', content: { type: 'web_fetch_result', url: URL_, content: { source: { type: 'text', data: PAGE } } } },
        ...claims.map((c) => ({ type: 'tool_use', id: `t${c.id}`, name: 'settle_claim', input: { id: c.id, ...(fixes[c.quote] ?? open) } })),
      ],
    };
  });
  const run = (over = {}) => checkAndCorrect({ post: POST, send, generate, lookupModels: ['claude-sonnet-5-6'], today: '2026-12-27', calls, ...over });
  return { run, seen, send };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const PORT = 'SSH listens on port 23.';
const V1 = 'Version one still works.';
const FIXES = {
  [PORT]: fix(PORT, 'SSH listens on port 22.'),
  [V1]: fix(V1, 'Version one was removed in 7.6.', 'Protocol version one was removed in release 7.6 of the server.'),
  'SSH listens on port 22.': fix('SSH listens on port 22.', 'SSH listens on port 22 by default.'),
};

describe('checkAndCorrect', () => {
  it('stops after one read when it finds nothing', async () => {
    const { run, seen, send } = setUp([[]]);
    const result = await run();
    expect(result).toMatchObject({ clean: true, claims: [] });
    expect(seen).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('reads the corrected post again, and stops when that finds nothing', async () => {
    const { run, seen } = setUp([[PORT], []], FIXES);
    const result = await run();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('SSH listens on port 22.');
    expect(seen[1]).not.toContain('port 23');
    expect(seen[1]).toContain('<settled>');
    expect(result.clean).toBe(true);
  });

  it('fixes what the second read finds, then stops without a third', async () => {
    const { run, seen } = setUp([[PORT], [V1, 'SSH listens on port 22.'], [V1]], FIXES);
    const result = await run();
    expect(seen).toHaveLength(2);
    expect(result.clean).toBe(false);
    expect(result.claims.map((c) => [c.round, c.outcome])).toEqual([[1, 'corrected'], [2, 'corrected'], [2, 'corrected']]);
    const { post } = applyCorrections({ post: POST, handover: result });
    expect(post).toContain('SSH listens on port 22 by default.\n\nVersion one was removed in 7.6.');
  });

  it('does not look up an open claim twice', async () => {
    const { run, send } = setUp([[V1], [V1, 'Version one still']]);
    const result = await run();
    expect(result.claims).toHaveLength(1);
    expect(result.clean).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('skips the second read at the budget, and says so', async () => {
    const { run, seen } = setUp([[PORT], []], FIXES);
    const result = await run({ budget: 0.07 });
    expect(seen).toHaveLength(1);
    expect(result.clean).toBe(false);
    expect(result.notes.join(' ')).toMatch(/not read a second time/);
  });

  it('keeps the first round when the second read fails', async () => {
    const { run } = setUp([[PORT], new Error('down')], FIXES);
    const result = await run();
    expect(result.failure).toBe(undefined);
    expect(result.clean).toBe(false);
    expect(result.claims[0].outcome).toBe('corrected');
    expect(result.notes.join(' ')).toMatch(/second read didn't finish/);
  });

  it('reports a failed first read as not checked', async () => {
    const { run } = setUp([new Error('down')]);
    expect((await run()).failure).toBe('down');
  });

  it('saves each step, never as clean or finished before the end', async () => {
    const saved = [];
    const { run } = setUp([[PORT], []], FIXES);
    await run({ save: (h) => saved.push(structuredClone(h)) });
    expect(saved[0].claims[0].outcome).toBe('open');
    expect(saved.slice(0, -1).every((h) => !h.clean && h.notes.includes("The check didn't finish."))).toBe(true);
    expect(saved.at(-1).clean).toBe(true);
  });
});
