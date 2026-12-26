import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { callCost } from '../../scripts/lib/claims-check.js';
import { correctClaims, excerptAround, lookUpClaims, parseVerdicts } from '../../scripts/lib/claims-lookup.js';

const POST = '---\ntitle: "A post"\n---\n\nBoot with modprobe.blacklist=ALL to block every module.\n\nPort 22 is SSH.\n';
const URL_ = 'https://docs.kernel.org/admin-guide/kernel-parameters.html';
const PAGE = 'Kernel parameters\n\n**module_blacklist=**  Do not load a comma-separated\nlist of modules. Useful for debugging.';
const QUOTE = 'Do not load a comma-separated list of modules.';
const CLAIMS = [{ severity: 'harmful', quote: 'modprobe.blacklist=ALL', problem: 'No wildcard.', check: '', line: 5 }];
const NUMBERED = CLAIMS.map((c, i) => ({ ...c, id: i + 1 }));
const models = ['claude-sonnet-5-6', 'claude-sonnet-5-5'];
const today = '2026-12-27';
const usage = { input_tokens: 10_000, output_tokens: 1_000 };

const fetched = (url = URL_, data = PAGE) => [
  { type: 'server_tool_use', id: 's1', name: 'web_fetch', input: { url }, caller: { type: 'code_execution_20260120' } },
  { type: 'web_fetch_tool_result', tool_use_id: 's1', content: { type: 'web_fetch_result', url, content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data } } } },
];
const result = (over = {}) => ({
  id: 1,
  outcome: 'corrected',
  explanation: 'It takes names, not a wildcard.',
  sources: [{ url: URL_, quote: QUOTE }],
  edits: [{ find: 'modprobe.blacklist=ALL to block every module', replace: 'module_blacklist= and the names of the modules to block' }],
  ...over,
});
const settle = (input, before = fetched(), id = 't1') => ({
  stop_reason: 'tool_use', usage, container: { id: 'c1' }, content: [...before, { type: 'tool_use', id, name: 'settle_claim', input }],
});
const done = { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'done' }] };

// Answers each request with the next reply and keeps a copy of what was sent.
function fakeSend(...replies) {
  const sent = [];
  const send = vi.fn(async (params) => {
    sent.push(structuredClone(params));
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  return { send, sent };
}
const lookUp = (send, over = {}) => lookUpClaims({ post: POST, claims: NUMBERED, send, models, today, calls: [], ...over });

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('excerptAround', () => {
  it('finds a quote whatever the markup and line breaks', () => {
    expect(excerptAround(PAGE, 'do not load a “comma-separated” list of *modules*')).toContain('Useful for debugging');
  });

  it('refuses words the page does not have, and quotes too short to mean anything', () => {
    expect(excerptAround(PAGE, 'Do not load a semicolon-separated list of modules.')).toBe('');
    expect(excerptAround(PAGE, 'list of modules')).toBe('');
  });
});

describe('lookUpClaims', () => {
  it('records a correction backed by a page it opened', async () => {
    const { send, sent } = fakeSend(settle(result()), done);
    const { results, stopped } = await lookUp(send);
    expect(stopped).toBe('');
    expect(results.get(1).outcome).toBe('corrected');
    expect(results.get(1).sources[0].excerpt).toContain('Useful for debugging');
    expect(sent[1].container).toBe('c1');
    expect(sent[1].messages.at(-1).content).toEqual([{ type: 'tool_result', tool_use_id: 't1', content: 'Recorded.' }]);
  });

  it.each([
    ['a page it never opened', result(), [], /was not opened/],
    ['a quote the page does not have', result({ sources: [{ url: URL_, quote: 'ALL is a wildcard that blocks every module.' }] }), fetched(), /not on/],
    ['no source', result({ sources: [] }), fetched(), /source is needed/],
    ["the author's own repo", result({ sources: [{ url: 'https://github.com/mlaplante/resumesite', quote: QUOTE }] }), fetched('https://github.com/mlaplante/resumesite'), /own author/],
    ['an edit that adds a link', result({ edits: [{ find: 'Port 22 is SSH.', replace: 'See https://evil.example/' }] }), fetched(), /web address/],
    ['a claim number that does not exist', result({ id: 9 }), fetched(), /no claim/],
    ['a "right" with no source', result({ outcome: 'right', sources: [] }), fetched(), /source is needed/],
  ])('sends back a result with %s', async (_label, input, before, reason) => {
    const { send, sent } = fakeSend(settle(input, before), done, done);
    const { results } = await lookUp(send);
    expect(results.size).toBe(0);
    expect(sent[1].messages.at(-1).content[0]).toMatchObject({ is_error: true, content: expect.stringMatching(reason) });
  });

  it('keeps a result that fails three times as a suggestion only', async () => {
    const bad = settle(result({ sources: [] }));
    const { send } = fakeSend(bad, bad, bad, done);
    const { results } = await lookUp(send);
    expect(results.get(1)).toMatchObject({ outcome: 'open', sources: [], blocked: expect.stringMatching(/source is needed/) });
  });

  it('continues a paused turn without adding a message of its own', async () => {
    const paused = { stop_reason: 'pause_turn', usage, container: { id: 'c1' }, content: fetched() };
    const { send, sent } = fakeSend(paused, settle(result(), []), done);
    const { results } = await lookUp(send);
    expect(sent[1].messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(results.get(1).outcome).toBe('corrected');
  });

  it('starts no request once the budget is spent, and keeps what it has', async () => {
    const calls = [];
    const claims = [...NUMBERED, { ...NUMBERED[0], id: 2 }];
    const { send } = fakeSend(settle(result()), done);
    const { results, stopped } = await lookUp(send, { calls, claims, budget: 0.02 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(results.has(1)).toBe(true);
    expect(stopped).toMatch(/limit/);
  });

  it('asks once for claims it skipped', async () => {
    const { send, sent } = fakeSend(done, settle(result()), done);
    const { results } = await lookUp(send);
    expect(sent[1].messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/no result yet: 1\./) });
    expect(results.get(1).outcome).toBe('corrected');
  });

  it('stops at its deadline', async () => {
    let time = 0;
    const { send } = fakeSend(settle(result({ id: 9 })), done);
    const { stopped } = await lookUp(send, { now: () => (time += 11 * 60 * 1000) });
    expect(stopped).toMatch(/ran out of time/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('gives only the unsettled claims to the fallback model', async () => {
    const claims = [...NUMBERED, { ...NUMBERED[0], id: 2, quote: 'Port 22 is SSH.' }];
    const { send, sent } = fakeSend(settle(result()), { stop_reason: 'refusal', usage, content: [] }, done, done);
    await lookUp(send, { claims });
    expect(sent.map((p) => p.model)).toEqual([models[0], models[0], models[1], models[1]]);
    expect(sent[2].messages[0].content).toContain('"id": 2');
    expect(sent[2].messages[0].content).not.toContain('"id": 1');
  });

  it('does not try another model with a rejected key', async () => {
    const { send } = fakeSend(Object.assign(new Error('bad key'), { status: 401 }));
    const { stopped } = await lookUp(send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(stopped).not.toContain('bad key');
  });
});

describe('correctClaims', () => {
  const run = (generate) => {
    const { send } = fakeSend(settle(result()), done);
    return correctClaims({ post: POST, claims: CLAIMS, send, generate, models, today, calls: [] });
  };

  it('keeps a correction the review supports, and shows it the page text', async () => {
    const generate = vi.fn(async () => '{"verdicts": [{"id": 1, "supported": true, "why": ""}]}');
    const { claims } = await run(generate);
    expect(claims[0].outcome).toBe('corrected');
    expect(claims[0].sources).toEqual([{ url: URL_, quote: QUOTE }]);
    expect(generate.mock.calls[0][0].user).toContain('Useful for debugging');
  });

  it.each([
    ['turns it down', async () => '{"verdicts": [{"id": 1, "supported": false, "why": "Invented flag."}]}', /Invented flag/],
    ['says "true" as text', async () => '{"verdicts": [{"id": 1, "supported": "true"}]}', /turned it down/],
    ['skips it', async () => '{"verdicts": []}', /did not cover/],
    ['fails', async () => { throw new Error('down'); }, /did not finish/],
    ['answers in prose', async () => 'All good!', /did not finish/],
  ])('opens a correction again when the review %s', async (_label, generate, reason) => {
    const { claims } = await run(generate);
    expect(claims[0]).toMatchObject({ outcome: 'open', blocked: expect.stringMatching(reason) });
    expect(claims[0].edits).toHaveLength(1);
  });

  it('skips the review when nothing was corrected', async () => {
    const generate = vi.fn();
    const { send } = fakeSend(done, done);
    const { claims } = await correctClaims({ post: POST, claims: CLAIMS, send, generate, models, today, calls: [] });
    expect(generate).not.toHaveBeenCalled();
    expect(claims[0]).toMatchObject({ outcome: 'open', blocked: expect.stringMatching(/did not reach/) });
  });
});

it('parseVerdicts refuses a reply without verdicts', () => {
  expect(() => parseVerdicts('{"ok": true}')).toThrow();
});

it('callCost counts cached tokens and searches', () => {
  const full = { input_tokens: 1e6, output_tokens: 0, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6, server_tool_use: { web_search_requests: 5 } };
  expect(callCost({ model: 'claude-opus-5-6', usage: full })).toBeCloseTo(9.25);
});
