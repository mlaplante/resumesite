import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import worker, { type Env } from '../../worker/index';
import schema from '../../worker/schema.sql?raw';

const testEnv = env as unknown as Env;

async function call(overrides: Partial<Env> = {}, method = 'GET') {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request('https://example.com/api/health', { method }),
    { ...testEnv, ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

beforeAll(async () => {
  const statements = schema.replace(/--[^\n]*/g, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (const statement of statements) await testEnv.DB.prepare(statement).run();
});

afterEach(() => vi.restoreAllMocks());

describe('/api/health', () => {
  it('answers 200 when the form has everything it needs', async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true });
  });

  it.each(['FE_API_KEY', 'TURNSTILE_SECRET', 'CONTACT_FROM', 'CONTACT_TO'] as const)(
    'answers 503 without saying why when %s is missing',
    async (key) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const response = await call({ [key]: '' });
      expect(response.status).toBe(503);
      expect(await response.text()).toBe('{"ok":false}');
    },
  );

  it('answers 503 when the database is unreachable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const DB = {
      prepare: () => ({}),
      batch: () => Promise.reject(new Error('no such table')),
    } as unknown as D1Database;
    const response = await call({ DB });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"ok":false}');
  });

  it('refuses other methods', async () => {
    const response = await call({}, 'POST');
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
  });
});
