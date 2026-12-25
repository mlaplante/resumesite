import type { Env } from '../index';

// Everything the contact form can't work without. Names only: they go to the
// Worker's own logs when one is missing, never into the response.
const REQUIRED = ['FE_API_KEY', 'TURNSTILE_SECRET', 'CONTACT_FROM', 'CONTACT_TO'] as const;

// Read-only check for the uptime monitors: can the contact form accept a
// message right now? Public, so the answer is yes or no and nothing else. It
// can't prove that mail is delivered, only that the pieces are in place.
export async function handleHealth(env: Env): Promise<Response> {
  const missing: string[] = REQUIRED.filter((key) => !env[key]);
  let ok = missing.length === 0;
  if (!ok) console.error('health: not configured', missing);

  try {
    await env.DB.batch([
      env.DB.prepare('SELECT 1 FROM contact_attempts LIMIT 1'),
      env.DB.prepare('SELECT 1 FROM submissions LIMIT 1'),
    ]);
  } catch (err) {
    ok = false;
    console.error('health: database check failed', String(err));
  }

  return Response.json(
    { ok },
    {
      status: ok ? 200 : 503,
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' },
    },
  );
}
