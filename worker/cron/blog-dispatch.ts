import type { Env } from '../index';

const BLOG_DISPATCH_URL =
  'https://api.github.com/repos/mlaplante/resumesite/actions/workflows/generate-blog-post.yml/dispatches';

// Fired by the "triggers.crons" entry in wrangler.jsonc (mirrored in
// cloudflare.config.ts). GitHub's schedule:
// trigger is unreliable for this repo (8-13h late, sometimes dropped), so the
// Worker starts the daily blog-draft workflow itself. The GitHub cron remains
// as a backup; the workflow's guard job skips it when today's draft exists.
export async function dispatchBlogDraft(env: Pick<Env, 'GH_DISPATCH_TOKEN'>): Promise<void> {
  if (!env.GH_DISPATCH_TOKEN) throw new Error('GH_DISPATCH_TOKEN is not set');

  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(BLOG_DISPATCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'resumesite-worker-cron', // GitHub rejects requests without one
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'master', inputs: { mode: 'auto' } }),
    });
    if (res.ok) return; // 204 No Content
    lastError = `${res.status} ${await res.text()}`;
    // 4xx (bad token, wrong permissions, bad input) won't fix itself.
    if (res.status < 500 && res.status !== 429) break;
    if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 5000));
  }
  // Throwing marks the invocation as failed in Workers observability.
  throw new Error(`Blog draft dispatch failed: ${lastError}`);
}
