import { describe, it, expect, vi, afterEach } from 'vitest';
import { env, createScheduledController } from 'cloudflare:test';
import worker from '../../worker/index';
import { dispatchBlogDraft } from '../../worker/cron/blog-dispatch';

// Every test stubs fetch, so nothing here can reach GitHub.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const TOKEN_ENV = { GH_DISPATCH_TOKEN: 'test-token' };

function stubFetch(...responses: Array<() => Response>) {
  const spy = vi.fn(async (..._args: Parameters<typeof fetch>) => {
    const next = responses.length > 1 ? responses.shift()! : responses[0];
    return next();
  });
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('dispatchBlogDraft', () => {
  it('POSTs a workflow_dispatch for master in auto mode', async () => {
    const spy = stubFetch(() => new Response(null, { status: 204 }));
    await dispatchBlogDraft(TOKEN_ENV);
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe(
      'https://api.github.com/repos/mlaplante/resumesite/actions/workflows/generate-blog-post.yml/dispatches',
    );
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init!.body as string)).toEqual({ ref: 'master', inputs: { mode: 'auto' } });
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer test-token');
    expect(headers['User-Agent']).toBeTruthy();
  });

  it('does not retry a 4xx and throws with the status', async () => {
    const spy = stubFetch(() => new Response('Bad credentials', { status: 401 }));
    await expect(dispatchBlogDraft(TOKEN_ENV)).rejects.toThrow(/401 Bad credentials/);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('retries a 5xx and succeeds on a later attempt', async () => {
    vi.useFakeTimers();
    const spy = stubFetch(
      () => new Response('oops', { status: 502 }),
      () => new Response(null, { status: 204 }),
    );
    const run = dispatchBlogDraft(TOKEN_ENV);
    await vi.runAllTimersAsync();
    await expect(run).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('gives up after three 5xx attempts', async () => {
    vi.useFakeTimers();
    const spy = stubFetch(() => new Response('down', { status: 503 }));
    const run = dispatchBlogDraft(TOKEN_ENV);
    const assertion = expect(run).rejects.toThrow(/503 down/);
    await vi.runAllTimersAsync();
    await assertion;
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('throws without calling GitHub when the secret is missing', async () => {
    const spy = stubFetch(() => new Response(null, { status: 204 }));
    await expect(dispatchBlogDraft({ GH_DISPATCH_TOKEN: '' })).rejects.toThrow(/GH_DISPATCH_TOKEN/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('scheduled handler', () => {
  it('dispatches the blog draft workflow when the cron fires', async () => {
    const spy = stubFetch(() => new Response(null, { status: 204 }));
    const controller = createScheduledController({ cron: '23 7 * * *', scheduledTime: Date.now() });
    await worker.scheduled(controller, { ...env, GH_DISPATCH_TOKEN: 'test-token' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toMatch(/generate-blog-post\.yml\/dispatches$/);
  });
});
