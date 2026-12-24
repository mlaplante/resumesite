// Build-time extraction behind the hunt library (pages/hunts.astro). Reads the
// KQL and SPL code blocks straight out of post Markdown, so a new post's
// queries appear on the next build and nothing is ever copied by hand. Kept
// free of astro:content so tests/lib/hunts.test.js can run it in plain Node.

export type HuntLang = 'kql' | 'spl';

export interface ExtractedHunt {
  lang: HuntLang;
  // The block's text, byte for byte as the post has it.
  query: string;
  // Nearest heading above the block, as plain text ('' when there is none).
  heading: string;
  // Position of that heading among all headings in the body, for pairing with
  // the ids Astro generates (-1 when there is none).
  headingIndex: number;
  // The paragraph that introduces the block, as plain text. Empty when the
  // block directly follows a heading or another block.
  lead: string;
  // Where the query reads from: table names for KQL, `index=...` for SPL.
  sources: string[];
}

export interface ExtractedPost {
  hunts: ExtractedHunt[];
  // Total headings seen. Callers compare it with Astro's own list before
  // trusting headingIndex.
  headingCount: number;
}

const LANG_BY_FENCE: Record<string, HuntLang> = {
  kql: 'kql',
  kusto: 'kql',
  spl: 'spl',
  splunk: 'spl',
};

// Tags that say nothing about the language. `plaintext` is deliberately not
// here: it is how a post marks a block that only resembles a query.
const UNLABELED = new Set(['', 'text']);

const fenceName = (info: string): string => info.trim().split(/\s+/)[0].toLowerCase();

// Names the language of a block nobody labeled, or null when it isn't clearly
// KQL or SPL. Strict on purpose, so the vendor-neutral pseudo-queries a few
// posts include are not passed off as Splunk searches.
export function guessQueryLang(code: string): HuntLang | null {
  if (/^\s*\|\s*tstats\b/.test(code)) return 'spl';
  if (/^\s*\(?\s*(?:index|sourcetype)\s*=/.test(code) && /^\s*\|/m.test(code)) return 'spl';
  const kql = maskKql(code);
  if (
    /^\s*(?:let\s+\w+\s*=|[A-Za-z_]\w*\s*\|)/.test(kql) &&
    /^\s*\|\s*(?:where|extend|project|summarize)\s/m.test(kql)
  ) {
    return 'kql';
  }
  return null;
}

function detectLang(info: string, query: string): HuntLang | null {
  const name = fenceName(info);
  if (Object.hasOwn(LANG_BY_FENCE, name)) return LANG_BY_FENCE[name];
  return UNLABELED.has(name) ? guessQueryLang(query) : null;
}

interface Fence {
  indent: number;
  marker: string;
  info: string;
  code: string;
  // Index of the closing line (or one past the end when it is never closed).
  end: number;
}

// Reads the fenced block that opens at lines[start], if one does.
function readFence(lines: string[], start: number): Fence | null {
  // Per CommonMark, the info string of a backtick fence cannot itself contain
  // a backtick; that is what keeps an inline ```comment``` in SPL from reading
  // as a fence.
  const open = lines[start].match(/^(\s*)(?:(`{3,})([^`]*)|(~{3,})(.*))$/);
  if (!open) return null;
  const indent = open[1].length;
  const marker = open[2] ?? open[4];
  const close = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`);
  const content: string[] = [];
  let end = start + 1;
  for (; end < lines.length && !close.test(lines[end]); end++) {
    // A fence inside a list item is indented; the same amount comes off each
    // content line.
    content.push(lines[end].replace(new RegExp(`^\\s{0,${indent}}`), ''));
  }
  return { indent, marker, info: open[3] ?? open[5] ?? '', code: content.join('\n'), end };
}

// Adds the missing `kql` / `spl` tag to blocks that are clearly one or the
// other. The draft generator runs every new post through this.
export function labelQueryFences(markdown: string): string {
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const fence = readFence(lines, i);
    if (!fence) continue;
    const lang = UNLABELED.has(fenceName(fence.info)) ? guessQueryLang(fence.code) : null;
    if (lang) lines[i] = `${' '.repeat(fence.indent)}${fence.marker}${lang}`;
    i = fence.end;
  }
  return lines.join('\n');
}

// Lines (1-based) of unlabeled blocks that pipe through a query command. Wider
// than guessQueryLang: this one asks a person to look, it decides nothing.
export function findUnlabeledQueries(markdown: string): number[] {
  const lines = markdown.split(/\r?\n/);
  const found: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const fence = readFence(lines, i);
    if (!fence) continue;
    if (
      UNLABELED.has(fenceName(fence.info)) &&
      (guessQueryLang(fence.code) ||
        /^\s*\|\s*(?:where|extend|project|summarize|stats|tstats|eval|rex|timechart|table)\s/m.test(fence.code))
    ) {
      found.push(i + 1);
    }
    i = fence.end;
  }
  return found;
}

// Inline Markdown to plain text. Code spans are lifted out first so that field
// names such as `*_time*` keep their characters.
export function plainText(markdown: string): string {
  const stripped = markdown
    .split(/(`+[^`]+`+)/)
    .map((part, i) =>
      i % 2 === 1
        ? part.replace(/^`+|`+$/g, '').trim()
        : part
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/(^|[^\\])\*{1,3}/g, '$1')
            .replace(/\\([^\w\s])/g, '$1'),
    )
    .join('');
  return stripped.replace(/\s+/g, ' ').trim();
}

const unique = (values: string[]): string[] => [...new Set(values)];

// Blank out string literals and drop comments, so table detection never reads
// a file path or a remark as code.
function maskKql(query: string): string {
  return query.replace(
    /@"[^"]*"|@'[^']*'|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*/g,
    (token) => (token.startsWith('//') ? '' : '""'),
  );
}

export function kqlTables(query: string): string[] {
  const code = maskKql(query);
  const locals = new Set([...code.matchAll(/\blet\s+(\w+)\s*=/g)].map((m) => m[1]));
  const found: { at: number; name: string }[] = [];
  // A table opens a statement, a `let` body, or a parenthesized subquery, and
  // is followed by a pipe.
  for (const m of code.matchAll(/(?:^|;|\(|\blet\s+\w+\s*=)\s*([A-Za-z_]\w*)\s*(?=\|)/g)) {
    found.push({ at: m.index, name: m[1] });
  }
  // `union A, B | ...`
  for (const m of code.matchAll(/\bunion\s+([^|();]+)\|/g)) {
    for (const part of m[1].replace(/\w+\s*=\s*\w+/g, '').split(',')) {
      const name = part.trim();
      if (/^[A-Za-z_]\w*$/.test(name)) found.push({ at: m.index, name });
    }
  }
  return unique(
    found.sort((a, b) => a.at - b.at).map((f) => f.name).filter((name) => !locals.has(name)),
  );
}

export function splIndexes(query: string): string[] {
  return unique(
    [...query.matchAll(/\bindex\s*=\s*"?([\w*:.-]+)"?/g)].map((m) => `index=${m[1]}`),
  );
}

export function extractHunts(body: string): ExtractedPost {
  const lines = body.split(/\r?\n/);
  const hunts: ExtractedHunt[] = [];
  let heading = '';
  let headingCount = 0;
  let paragraph: string[] = [];
  let paragraphClosed = false;
  let inList = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fence = readFence(lines, i);
    if (fence) {
      i = fence.end;
      const query = fence.code;
      const lang = detectLang(fence.info, query);
      if (lang && query.trim()) {
        // A list item introduces the block only when it says so with a colon;
        // otherwise it is just the last of several points above it.
        const lead = plainText(paragraph.join(' '));
        hunts.push({
          lang,
          query,
          heading,
          headingIndex: headingCount - 1,
          lead: inList && !lead.endsWith(':') ? '' : lead,
          sources: lang === 'kql' ? kqlTables(query) : splIndexes(query),
        });
      }
      paragraph = [];
      continue;
    }

    const atx = line.match(/^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/);
    if (atx) {
      heading = plainText(atx[1]);
      headingCount++;
      paragraph = [];
      continue;
    }

    if (!line.trim()) {
      paragraphClosed = true;
      continue;
    }
    if (paragraphClosed || paragraph.length === 0) {
      paragraph = [];
      inList = false;
    }
    paragraphClosed = false;
    // Drop list and quote markers, and start over at each new list item.
    const item = line.match(/^\s*(?:[-*+]|\d+[.)]|>)\s+(.*)$/);
    if (item) {
      paragraph = [item[1]];
      inList = !line.trim().startsWith('>');
    } else if (!line.trim().startsWith('|')) paragraph.push(line.trim());
  }

  return { hunts, headingCount };
}

// CVE ids named anywhere in a post, in order of first mention.
export function extractCves(body: string): string[] {
  return unique([...body.matchAll(/\bCVE-\d{4}-\d{4,}\b/gi)].map((m) => m[0].toUpperCase()));
}
