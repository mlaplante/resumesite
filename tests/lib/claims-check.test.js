import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  CHECK_MAX_TOKENS,
  CLAIMS_SYSTEM,
  MAX_CLAIMS,
  checkClaims,
  claimsPrompt,
  codeSpan,
  costNote,
  findLine,
  parseClaims,
  plain,
  renderReport,
} from '../../scripts/lib/claims-check.js';
import { createGenerate } from '../../scripts/lib/anthropic.js';

const POST = [
  '---',
  'title: "A post"',
  '---',
  '',
  'Run this to block modules:',
  '',
  '```bash',
  '  modprobe.blacklist=ALL',
  'grep -v ":443" log.txt | wc -l',
  '```',
].join('\n');

const claim = (over = {}) => ({
  severity: 'harmful',
  quote: 'modprobe.blacklist=ALL',
  problem: 'There is no ALL wildcard, so nothing is blocked.',
  check: 'kernel-parameters.txt',
  ...over,
});
const reply = (...claims) => JSON.stringify({ claims });
const today = '2026-12-26';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('findLine', () => {
  it('finds the line that holds a quote, whatever its indentation', () => {
    expect(findLine(POST, 'modprobe.blacklist=ALL')).toBe(8);
    expect(findLine(POST, 'grep  -v ":443"   log.txt')).toBe(9);
  });

  it('returns 0 for text the post does not contain', () => {
    expect(findLine(POST, 'rm -rf /')).toBe(0);
    expect(findLine(POST, '  ')).toBe(0);
  });
});

describe('parseClaims', () => {
  it('keeps claims that quote the post, most serious first', () => {
    const { claims, dropped } = parseClaims(
      reply(claim({ severity: 'unsure', quote: 'Run this to block modules:' }), claim()),
      POST,
    );
    expect(claims.map((c) => [c.severity, c.line])).toEqual([['harmful', 8], ['unsure', 5]]);
    expect(dropped).toBe(0);
  });

  it('drops and counts claims it cannot place or read', () => {
    const { claims, dropped } = parseClaims(
      reply(claim({ quote: 'not in the post' }), claim({ severity: 'catastrophic' }), claim({ problem: '' }), null, claim()),
      POST,
    );
    expect(claims).toHaveLength(1);
    expect(dropped).toBe(4);
  });

  it('reads JSON that arrives inside a code fence', () => {
    expect(parseClaims(`\`\`\`json\n${reply(claim())}\n\`\`\``, POST).claims).toHaveLength(1);
  });

  it('caps the list and counts the rest', () => {
    const { claims, dropped } = parseClaims(reply(...Array(MAX_CLAIMS + 3).fill(claim())), POST);
    expect(claims).toHaveLength(MAX_CLAIMS);
    expect(dropped).toBe(3);
  });

  it.each([['prose', 'Looks good to me!'], ['cut-off JSON', '{"claims": [{"sev'], ['a missing list', '{"ok": true}']])(
    'throws on %s instead of reading it as a clean post',
    (_label, text) => {
      expect(() => parseClaims(text, POST)).toThrow();
    },
  );
});

describe('rendering', () => {
  it('neutralizes markup, mentions and links in model text', () => {
    const out = plain('Ask @octocat <img src=x> [click](https://evil.example) **now** www.evil.example');
    expect(out).not.toMatch(/@octocat|<img|\[click\]|https:\/\/|\*\*|www\.evil/);
  });

  it('keeps a quote with backticks inside one code span', () => {
    expect(codeSpan('use `perf` here')).toBe('``use `perf` here``');
    expect(codeSpan('`perf`')).toBe('`` `perf` ``');
  });

  it('puts a multi-line quote on one line', () => {
    expect(codeSpan('a\n\n# b')).toBe('`a # b`');
  });

  it('lists each claim with its line and says when nothing was found', () => {
    const full = renderReport({ claims: [{ ...claim(), line: 8 }] });
    expect(full).toContain('1 claim looks doubtful');
    expect(full).toContain('- [ ] **Line 8:** `modprobe.blacklist=ALL`');
    expect(full).toContain('never blocks the merge');
    expect(renderReport({ claims: [] })).toContain('not proof that the post is right');
  });

  it('adds up what every billed response cost', () => {
    const usage = { input_tokens: 10_000, output_tokens: 8_000 };
    expect(costNote([{ model: 'claude-opus-5-6', usage }])).toContain('about $0.20');
    expect(costNote([{ model: 'claude-opus-5-6', usage }, { model: 'claude-sonnet-5-5', usage }])).toContain('about $0.30');
    expect(costNote([{ model: 'some-new-model', usage }])).not.toContain('$');
    expect(costNote([])).toBe('');
  });
});

describe('checkClaims', () => {
  it('sends the whole post and reports what came back', async () => {
    const generate = vi.fn(async () => reply(claim()));
    const { ok, report } = await checkClaims({ post: POST, generate, today });
    expect(generate).toHaveBeenCalledWith({ system: CLAIMS_SYSTEM, user: claimsPrompt(POST, { today }), maxTokens: CHECK_MAX_TOKENS });
    expect(ok).toBe(true);
    expect(report).toContain('Line 8');
  });

  it('says the post was not checked when the reply is unreadable', async () => {
    const { ok, report } = await checkClaims({ post: POST, generate: async () => 'Looks fine.', today });
    expect(ok).toBe(false);
    expect(report).toContain('has not been checked');
    expect(report).not.toContain('Nothing looked doubtful');
  });

  it('counts a refused response in the cost and keeps API errors out of the comment', async () => {
    const usage = { input_tokens: 1000, output_tokens: 10 };
    const responses = [
      { stop_reason: 'refusal', content: [], usage },
      Object.assign(new Error('credit balance too low'), { status: 400 }),
    ];
    const create = vi.fn(async () => {
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    });
    const calls = [];
    const generate = createGenerate({
      client: { messages: { stream: (params) => ({ finalMessage: () => create(params) }) } },
      models: ['claude-opus-5-6', 'claude-sonnet-5-5'],
      onMessage: (model, message) => calls.push({ model, usage: message.usage }),
    });
    const { ok, report } = await checkClaims({ post: POST, generate, today, calls });
    expect(ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(report).toContain('has not been checked');
    expect(report).toContain('claude-opus-5-6');
    expect(report).not.toContain('credit balance');
  });
});
