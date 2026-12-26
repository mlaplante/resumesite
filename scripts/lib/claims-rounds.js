/**
 * Checks a draft and corrects it, in rounds: read the whole post, look up what
 * looks doubtful, apply what holds up, then read the corrected post again.
 *
 * It stops as soon as a read finds nothing new, and after MAX_ROUNDS at the
 * latest. A second read catches errors the first one missed and errors that a
 * correction brought in. Nothing reads the post again after the last round's
 * corrections, and the pull request comment says so.
 */

import { checkClaims, squash, totalCost } from './claims-check.js';
import { applyCorrections, hashPost } from './claims-fix.js';
import { DEFAULT_BUDGET_USD, correctClaims } from './claims-lookup.js';

export const MAX_ROUNDS = 2;

// The prompt asks the second read not to list these again; this makes sure.
const repeats = (claim, settled) =>
  settled.some((s) => {
    if (s.outcome === 'corrected') return false;
    const [a, b] = [squash(claim.quote), squash(s.quote)];
    return a.includes(b) || b.includes(a);
  });

/**
 * Returns the hand-over for scripts/apply-claims.js and never touches the post
 * itself. `save` is called with it after every step, so what is known so far
 * survives if the job is cut off.
 */
export async function checkAndCorrect({ post, send, generate, lookupModels, today, calls, budget = DEFAULT_BUDGET_USD, save = () => {}, now }) {
  const notes = [];
  let claims = [];
  let current = post;
  let dropped = 0;
  let clean = false;
  let failure;
  const handover = (more) => ({ sha256: hashPost(post), finalSha256: hashPost(current), claims, dropped, clean, notes, failure, calls, ...more });
  const cutOff = () => save(handover({ notes: [...notes, "The check didn't finish."] }));

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    if (round > 1 && totalCost(calls) >= budget) {
      notes.push(`The $${budget.toFixed(2)} limit was reached, so the post was not read a second time.`);
      break;
    }
    const check = await checkClaims({ post: current, generate, today, calls, settled: claims });
    if (!check.ok) {
      if (round === 1) failure = check.failure;
      else notes.push("The second read didn't finish, so nothing has checked the post since the corrections above.");
      break;
    }
    dropped += check.dropped;
    const fresh = check.claims.filter((c) => !repeats(c, claims));
    if (fresh.length === 0) {
      clean = true;
      break;
    }

    const before = claims;
    claims = [...before, ...fresh.map((c) => ({ ...c, round, outcome: 'open', blocked: 'the look-up did not finish' }))];
    cutOff();
    const fixed = await correctClaims({ post: current, claims: fresh, send, generate, models: lookupModels, today, calls, budget, now });
    if (fixed.note && !notes.includes(fixed.note)) notes.push(fixed.note);
    // The same code that will apply them for real, so both jobs see one post.
    ({ post: current, claims } = applyCorrections({
      post,
      handover: { sha256: hashPost(post), claims: [...before, ...fixed.claims.map((c) => ({ ...c, round }))] },
    }));
    cutOff();
  }
  const result = handover();
  save(result);
  return result;
}
