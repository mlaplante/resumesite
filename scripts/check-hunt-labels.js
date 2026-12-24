#!/usr/bin/env node

/**
 * Warns about KQL and SPL blocks in new posts that carry no language tag.
 *
 * /hunts is built from tagged blocks and only recognizes an untagged one when
 * it is unmistakable, so an untagged query can go missing from the library.
 * Prints GitHub annotations and always exits 0: a missing tag is worth a look
 * during review, never a reason to hold a post back.
 *
 * Usage: node scripts/check-hunt-labels.js
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findUnlabeledQueries } from '../blog-src/src/utils/hunts.ts';
import { POSTS_DIR } from './lib/blog-post.js';

// Older posts are grandfathered: the ones with untagged queries are already
// handled by the library.
const EXPECTED_FROM = '2026-12-24';

let count = 0;
for (const file of readdirSync(POSTS_DIR)) {
  if (!/^\d{4}-\d{2}-\d{2}-.*\.md$/.test(file) || file < EXPECTED_FROM) continue;
  for (const line of findUnlabeledQueries(readFileSync(join(POSTS_DIR, file), 'utf8'))) {
    count++;
    console.log(
      `::warning file=blog-src/src/content/posts/${file},line=${line},title=Untagged query::` +
        'This block looks like a query but has no language. Tag it kql or spl to list it on /hunts, or plaintext to leave it out.',
    );
  }
}
console.log(count === 0 ? 'Every query in new posts is tagged.' : `${count} untagged block(s) to look at.`);
