import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  slugify,
  isValidTitle,
  extractTitle,
  extractFirstHeading,
  reconcileTitle,
  extractTags,
  findExactDuplicate,
  stripTitleDirective,
  stripLeadingHeading,
  makeExcerpt,
  findTruncation,
  buildFrontmatter,
  findMostSimilar,
  findMostSimilarSemantic,
  pickUniqueTopic,
  parseNewsPick,
  newsTopicPickerPrompt,
  topicUserPrompt,
  gitUserPrompt,
  topicPickerPrompt,
  sourcesSection,
  evergreenFocusArea,
  focusActive,
  EVERGREEN_FOCUS_AREAS,
  PICK_TOPIC_MAX_ATTEMPTS,
  NEWS_TOPIC_ATTEMPTS,
  DUPLICATE_THRESHOLD,
  SEMANTIC_THRESHOLD,
} from '../../scripts/lib/blog-post.js';

describe('slugify', () => {
  it('lowercases and dashes the input', () => {
    expect(slugify('Hello, World! 2026')).toBe('hello-world-2026');
  });
  it('trims leading and trailing separators', () => {
    expect(slugify('--Foo--')).toBe('foo');
  });
});

describe('isValidTitle', () => {
  it('accepts a normal multi-word title', () => {
    expect(isValidTitle('Implementing Zero-Trust Network Segmentation with eBPF')).toBe(true);
  });
  it('rejects file paths', () => {
    expect(isValidTitle('templates/k8srequiredlabels.yaml')).toBe(false);
  });
  it('rejects file extensions even without slash', () => {
    expect(isValidTitle('My great config.yaml')).toBe(false);
  });
  it('rejects too-short titles', () => {
    expect(isValidTitle('AWS Side')).toBe(false);
  });
  it('rejects code-identifier-heavy titles', () => {
    expect(isValidTitle('snake_case dotted.thing kebab-words long-thing')).toBe(false);
  });
  it('rejects single-word titles', () => {
    expect(isValidTitle('Engineering')).toBe(false);
  });
  it('rejects empty / nullish input', () => {
    expect(isValidTitle('')).toBe(false);
    expect(isValidTitle(null)).toBe(false);
    expect(isValidTitle(undefined)).toBe(false);
  });
  it('rejects very long titles', () => {
    expect(isValidTitle('A'.repeat(200))).toBe(false);
  });
  it('rejects titles that start with their own label residue', () => {
    expect(isValidTitle('Title: Things About Things')).toBe(false);
  });
});

describe('extractTitle', () => {
  it('prefers an explicit TITLE: directive', () => {
    const content = 'TITLE: A Clear Useful Title\n\n# Some Other Heading\n\nBody';
    expect(extractTitle(content)).toBe('A Clear Useful Title');
  });

  it('falls back to the first H1 when TITLE directive is absent', () => {
    expect(extractTitle('# A Practical Guide to eBPF Tracing\n\nBody')).toBe(
      'A Practical Guide to eBPF Tracing',
    );
  });

  it('returns null when the first H1 is a bogus file path', () => {
    expect(extractTitle('# templates/k8srequiredlabels.yaml\n\nBody')).toBeNull();
  });

  it('ignores H1s inside fenced code blocks', () => {
    const content = 'Some intro\n\n```\n# inside fence\n```\n\n# Actual Heading For This Post\n\nBody';
    expect(extractTitle(content)).toBe('Actual Heading For This Post');
  });

  it('strips wrapping backticks / asterisks from a valid title', () => {
    expect(extractTitle('# `My Great Post Title Here`\n\nBody')).toBe('My Great Post Title Here');
  });

  it('returns null when an explicit TITLE directive is invalid AND no good fallback exists', () => {
    expect(extractTitle('TITLE: foo.yaml\n\n# bar.yml\n\nbody')).toBeNull();
  });

  it('returns null on non-string input', () => {
    expect(extractTitle(null)).toBeNull();
    expect(extractTitle(42)).toBeNull();
  });
});

describe('stripTitleDirective', () => {
  it('removes the leading TITLE: line and the blank line after', () => {
    const out = stripTitleDirective('TITLE: A Good Title\n\n# A Good Title\n\nBody');
    expect(out).toBe('# A Good Title\n\nBody');
  });
  it('removes a TAGS: line following the TITLE: line', () => {
    const out = stripTitleDirective('TITLE: A Good Title\nTAGS: kubernetes, ebpf\n\n# A Good Title\n\nBody');
    expect(out).toBe('# A Good Title\n\nBody');
  });
  it('leaves content unchanged when no TITLE: directive is present', () => {
    expect(stripTitleDirective('# Heading\n\nBody')).toBe('# Heading\n\nBody');
  });
});

describe('stripLeadingHeading', () => {
  it('removes an opening ATX H1 and the blank lines after it', () => {
    expect(stripLeadingHeading('# A Good Title\n\nBody\n\n## Section')).toBe('Body\n\n## Section');
  });
  it('removes an opening setext H1', () => {
    expect(stripLeadingHeading('A Good Title\n==========\n\nBody')).toBe('Body');
  });
  it('leaves a body that starts with prose or an H2 alone', () => {
    expect(stripLeadingHeading('Body first\n\n# Later H1')).toBe('Body first\n\n# Later H1');
    expect(stripLeadingHeading('## Section\n\nBody')).toBe('## Section\n\nBody');
  });
  it('returns an empty string for non-string input', () => {
    expect(stripLeadingHeading(null)).toBe('');
  });
});

describe('extractFirstHeading', () => {
  it('returns the first H1 outside code fences', () => {
    expect(extractFirstHeading('intro\n\n```\n# fenced\n```\n\n# Real Heading\n\nBody')).toBe('Real Heading');
  });
  it('also accepts an H2 as the opening heading', () => {
    expect(extractFirstHeading('## Taming the Fire: Automating Incident Response\n\nBody')).toBe(
      'Taming the Fire: Automating Incident Response',
    );
  });
  it('skips the TITLE directive line', () => {
    expect(extractFirstHeading('TITLE: Something Else Entirely\n\n## The Actual Body Heading\n\nBody')).toBe(
      'The Actual Body Heading',
    );
  });
  it('returns null when there is no heading', () => {
    expect(extractFirstHeading('just prose, no headings')).toBeNull();
    expect(extractFirstHeading(null)).toBeNull();
  });
});

describe('reconcileTitle', () => {
  it('keeps the directive title when it matches the body heading', () => {
    const content = 'TITLE: Securing Kubernetes with eBPF\n\n# Securing Kubernetes with eBPF\n\nBody';
    expect(reconcileTitle('Securing Kubernetes with eBPF', content)).toBe('Securing Kubernetes with eBPF');
  });
  it('prefers the body heading when the directive title is unrelated (stray code line)', () => {
    const content =
      'TITLE: Define the Lambda function\n\n## Taming the Fire: Automating Incident Response with Serverless and IaC\n\nBody';
    expect(reconcileTitle('Define the Lambda function', content)).toBe(
      'Taming the Fire: Automating Incident Response with Serverless and IaC',
    );
  });
  it('falls back to the body heading when no title was extracted at all', () => {
    const content = '## Automating Kubernetes Policy Enforcement with OPA Gatekeeper\n\nBody';
    expect(reconcileTitle(null, content)).toBe('Automating Kubernetes Policy Enforcement with OPA Gatekeeper');
  });
  it('keeps the title when the body heading is itself invalid', () => {
    const content = 'TITLE: A Perfectly Good Post Title\n\n# config.yaml\n\nBody';
    expect(reconcileTitle('A Perfectly Good Post Title', content)).toBe('A Perfectly Good Post Title');
  });
});

describe('extractTags', () => {
  it('parses, slugifies, and dedupes the TAGS directive', () => {
    const content = 'TITLE: A Post\nTAGS: Kubernetes, eBPF, Incident Response, kubernetes\n\nBody';
    expect(extractTags(content)).toEqual(['kubernetes', 'ebpf', 'incident-response']);
  });
  it('caps at 6 tags', () => {
    const content = 'TAGS: a1, b2, c3, d4, e5, f6, g7, h8\n\nBody';
    expect(extractTags(content)).toHaveLength(6);
  });
  it('returns [] when the directive is missing or empty', () => {
    expect(extractTags('# Heading\n\nBody')).toEqual([]);
    expect(extractTags(null)).toEqual([]);
  });
});

describe('findExactDuplicate', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'posts-'));
    writeFileSync(
      join(dir, '2026-05-03-building-immutable-infrastructure.md'),
      '---\ntitle: "Building Immutable Infrastructure"\ndate: 2026-05-03\n---\n\nBody',
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('detects a slug collision regardless of date prefix', () => {
    expect(findExactDuplicate('Building Immutable Infrastructure!', undefined, dir)).toBe(
      '2026-05-03-building-immutable-infrastructure.md',
    );
  });
  it('detects a case-insensitive exact title match', () => {
    expect(findExactDuplicate('BUILDING IMMUTABLE INFRASTRUCTURE', 'other-slug', dir)).toBe(
      '2026-05-03-building-immutable-infrastructure.md',
    );
  });
  it('returns null for a genuinely new post', () => {
    expect(findExactDuplicate('A Totally Different Topic', undefined, dir)).toBeNull();
  });
  it('returns null when the posts directory does not exist', () => {
    expect(findExactDuplicate('Anything At All', undefined, join(dir, 'nope'))).toBeNull();
  });
});

describe('makeExcerpt', () => {
  it('skips the H1 and trims to 150 chars + ellipsis', () => {
    const body = '# Title\n\nThis is the body of the post. '.repeat(20);
    const ex = makeExcerpt(body);
    expect(ex.endsWith('...')).toBe(true);
    expect(ex.length).toBeLessThanOrEqual(155);
    expect(ex.startsWith('This is the body')).toBe(true);
  });
  it('strips a TITLE: directive before computing', () => {
    const body = 'TITLE: Foo Bar Baz Qux\n\n# Foo Bar Baz Qux\n\nReal body content here.';
    expect(makeExcerpt(body)).toBe('Real body content here....');
  });
  it('never cuts mid-word at the 150-char limit', () => {
    const body = '# Title\n\n' + 'supercalifragilistic '.repeat(20);
    const ex = makeExcerpt(body);
    expect(ex.endsWith('supercalifragilistic...')).toBe(true);
  });
  it('collapses line breaks when the opening paragraph is short', () => {
    // A newline here reaches the frontmatter as an unindented multi-line
    // double-quoted scalar, which is invalid YAML and fails the site build.
    const body = '# Title\n\nShort opening paragraph.\n\nSecond paragraph\nwraps here.';
    expect(makeExcerpt(body)).toBe(
      'Short opening paragraph. Second paragraph wraps here....',
    );
  });
  it('strips common markdown punctuation', () => {
    const body = '# Title\n\n**Bold** and `code` and [link](http://x) text';
    expect(makeExcerpt(body)).not.toContain('**');
    expect(makeExcerpt(body)).not.toContain('`');
    expect(makeExcerpt(body)).not.toContain('[');
  });
});

describe('buildFrontmatter', () => {
  it('escapes double quotes in title and excerpt', () => {
    const fm = buildFrontmatter({
      title: 'A "quoted" Title',
      date: '2026-05-17',
      category: 'thought-leadership',
      excerpt: 'It "works"',
    });
    expect(fm).toContain('title: "A \\"quoted\\" Title"');
    expect(fm).toContain('excerpt: "It \\"works\\""');
    expect(fm.startsWith('---\n')).toBe(true);
    expect(fm.endsWith('---')).toBe(true);
  });

  it('emits the extracted tags as a YAML list', () => {
    const fm = buildFrontmatter({
      title: 'A Post',
      date: '2026-05-17',
      category: 'thought-leadership',
      excerpt: 'Body',
      tags: ['kubernetes', 'ebpf'],
    });
    expect(fm).toContain('tags: ["kubernetes", "ebpf"]');
  });

  it('emits an empty tags list when no tags are supplied', () => {
    const fm = buildFrontmatter({
      title: 'A Post',
      date: '2026-05-17',
      category: 'thought-leadership',
      excerpt: 'Body',
    });
    expect(fm).toContain('tags: []');
  });

  it('emits a commented series hint when no series is supplied', () => {
    const fm = buildFrontmatter({
      title: 'A Post',
      date: '2026-05-17',
      category: 'thought-leadership',
      excerpt: 'Body',
    });
    expect(fm).toContain('# series:');
    expect(fm).toContain('# seriesOrder:');
    // The hint must be a YAML comment, never active frontmatter.
    expect(fm).not.toMatch(/^series:/m);
  });

  it('emits real series frontmatter when a series is supplied', () => {
    const fm = buildFrontmatter({
      title: 'A Post',
      date: '2026-05-17',
      category: 'thought-leadership',
      excerpt: 'Body',
      series: 'Zero Trust Deep Dive',
      seriesOrder: 2,
    });
    expect(fm).toMatch(/^series: "Zero Trust Deep Dive"$/m);
    expect(fm).toMatch(/^seriesOrder: 2$/m);
    expect(fm).not.toContain('# series:');
  });
});

describe('findMostSimilar (lexical Jaccard)', () => {
  it('returns the highest-overlap existing title and its score', () => {
    const result = findMostSimilar('Securing Kubernetes with eBPF', [
      'Zero Trust Network Segmentation',
      'Securing Kubernetes with eBPF Advanced Patterns',
      'GitOps Patterns',
    ]);
    expect(result.title).toBe('Securing Kubernetes with eBPF Advanced Patterns');
    expect(result.score).toBeGreaterThan(0.5);
  });
  it('returns score 0 for completely disjoint sets', () => {
    const result = findMostSimilar('Cooking with Cast Iron', ['Quantum Cryptography 101']);
    expect(result.score).toBe(0);
  });
});

describe('findMostSimilarSemantic (cosine of provided embeddings)', () => {
  // Cleanup the on-disk embeddings cache between runs.
  const cachePath = join(process.cwd(), 'scripts', '.embeddings-cache.json');
  afterEach(() => {
    if (existsSync(cachePath)) rmSync(cachePath);
  });

  it('matches the post with the closest embedding vector', async () => {
    const embed = async (text) => {
      if (text.includes('eBPF')) return [1, 0.9, 0.1, 0.2];
      if (text.includes('Istio')) return [0.95, 0.95, 0.05, 0.15];
      if (text.includes('Cast Iron')) return [0.1, 0.2, 1, 0.8];
      return [0, 0, 0, 0];
    };
    const result = await findMostSimilarSemantic(
      { title: 'Zero Trust with eBPF', excerpt: '' },
      [
        { title: 'Zero Trust with Istio', excerpt: '' },
        { title: 'Cooking with Cast Iron', excerpt: '' },
      ],
      embed,
    );
    expect(result.title).toBe('Zero Trust with Istio');
    expect(result.score).toBeGreaterThan(SEMANTIC_THRESHOLD);
  });

  it('caches embeddings to avoid recomputing', async () => {
    let calls = 0;
    const embed = async () => {
      calls++;
      return [0.1, 0.2, 0.3, 0.4];
    };
    const posts = [{ title: 'Post One', excerpt: '' }, { title: 'Post Two', excerpt: '' }];
    await findMostSimilarSemantic({ title: 'Candidate', excerpt: '' }, posts, embed);
    const firstRun = calls;
    expect(firstRun).toBe(3); // candidate + 2 existing
    await findMostSimilarSemantic({ title: 'Candidate', excerpt: '' }, posts, embed);
    // All three texts already cached — no new calls.
    expect(calls).toBe(firstRun);
  });

  it('does not reuse cached vectors across embedding models', async () => {
    let calls = 0;
    const makeEmbed = (model) => {
      const embed = async () => {
        calls++;
        return [0.1, 0.2, 0.3, 0.4];
      };
      embed.model = model;
      return embed;
    };
    const posts = [{ title: 'Post One', excerpt: '' }];
    await findMostSimilarSemantic({ title: 'Candidate', excerpt: '' }, posts, makeEmbed('old-model'));
    expect(calls).toBe(2);
    await findMostSimilarSemantic({ title: 'Candidate', excerpt: '' }, posts, makeEmbed('new-model'));
    // A different model must re-embed rather than hit the old model's cache.
    expect(calls).toBe(4);
  });

  it('throws when embed returns a non-array', async () => {
    await expect(
      findMostSimilarSemantic(
        { title: 'Anything Anywhere', excerpt: '' },
        [{ title: 'Other', excerpt: '' }],
        async () => null,
      ),
    ).rejects.toThrow(/Embedding function returned a non-vector/);
  });
});

describe('pickUniqueTopic', () => {
  it('returns a fresh candidate on the first try when it is not a duplicate', async () => {
    let calls = 0;
    const generate = async () => {
      calls++;
      return 'A Brand New Topic About Quantum Networking';
    };
    const { topic, source } = await pickUniqueTopic(generate, ['Cloud Security Basics']);
    expect(source).toBeNull();
    expect(topic).toBe('A Brand New Topic About Quantum Networking');
    expect(calls).toBe(1);
  });

  it('retries when the LLM picks a near-duplicate (lexical mode)', async () => {
    const responses = [
      'Zero Trust Network Segmentation', // duplicate of existing
      'A Completely Different Topic About Quantum Networking', // unique
    ];
    let i = 0;
    const generate = async () => responses[i++];
    const { topic } = await pickUniqueTopic(generate, ['Zero Trust Network Segmentation Strategies']);
    expect(topic).toBe('A Completely Different Topic About Quantum Networking');
    expect(i).toBe(2);
  });

  it('rejects an exact-title repeat even if similarity scoring would pass', async () => {
    const responses = [
      'zero trust network segmentation strategies', // exact (case-insensitive) repeat
      'A Completely Different Topic About Quantum Networking',
    ];
    let i = 0;
    const generate = async () => responses[i++];
    // Embed reports everything as dissimilar — only the exact-match guard can catch it.
    const embed = async (text) =>
      text === 'zero trust network segmentation strategies'
        ? [1, 0, 0]
        : text.includes('Quantum')
          ? [0, 1, 0]
          : [0, 0, 1];
    const { topic } = await pickUniqueTopic(generate, ['Zero Trust Network Segmentation Strategies'], embed);
    expect(topic).toBe('A Completely Different Topic About Quantum Networking');
    expect(i).toBe(2);
  });

  it('throws after the retry budget is exhausted', async () => {
    const generate = async () => 'Zero Trust Network Segmentation';
    await expect(
      pickUniqueTopic(generate, ['Zero Trust Network Segmentation Patterns']),
    ).rejects.toThrow(/Could not find a sufficiently unique topic/);
  });

  it('falls back from semantic to lexical if embed throws', async () => {
    let embedCalls = 0;
    const embed = async () => {
      embedCalls++;
      throw new Error('rate limited');
    };
    let genCalls = 0;
    const generate = async () => {
      genCalls++;
      return 'A Fresh Unrelated Topic Title';
    };
    const { topic } = await pickUniqueTopic(generate, [{ title: 'Old Thing', excerpt: '' }], embed);
    expect(topic).toBe('A Fresh Unrelated Topic Title');
    // embed was attempted (1 candidate try) but the function still completed.
    expect(embedCalls).toBeGreaterThanOrEqual(1);
    expect(genCalls).toBe(1);
  });
});

describe('findTruncation', () => {
  it('accepts a body that ends on a finished sentence', () => {
    expect(findTruncation('Some intro.\n\nAnd a closing thought that lands.')).toBeNull();
  });

  it('accepts a body that ends on a closed code block', () => {
    expect(findTruncation('Run it:\n\n```bash\nmake install\n```')).toBeNull();
  });

  it('accepts a body that ends on a heading or a table row', () => {
    expect(findTruncation('Intro.\n\n## What Next')).toBeNull();
    expect(findTruncation('Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |')).toBeNull();
  });

  // Regression: the author signature block legitimately ends without sentence
  // punctuation, and flagging it made every signed post a false positive.
  it('ignores a trailing author signature block', () => {
    const body = [
      'A complete post that ends properly.',
      '',
      '---',
      '',
      '**Michael LaPlante**  ',
      'SVP, Information Security & Operations  ',
      '15+ Years Engineering Experience',
    ].join('\n');
    expect(findTruncation(body)).toBeNull();
  });

  it('flags an unclosed code fence', () => {
    const body = 'Here is the driver:\n\n```c\nint main(void) {\n  return 0;';
    expect(findTruncation(body)).toMatch(/unbalanced code fence/);
  });

  it('flags prose cut mid-sentence', () => {
    expect(findTruncation('Intro.\n\nThe key thing to remember about mmap is')).toMatch(
      /ends mid-sentence/,
    );
  });

  // The exact shape that shipped 65 truncated posts: Gemini stopped mid-identifier
  // inside a code block after hitting maxOutputTokens, and returned HTTP 200.
  it('flags a body cut mid-identifier inside a code block', () => {
    const body = '```c\nmy_driver_class = class_create(THIS_';
    expect(findTruncation(body)).toBeTruthy();
  });

  it('flags an empty body', () => {
    expect(findTruncation('')).toMatch(/empty/);
    expect(findTruncation(null)).toMatch(/empty/);
  });
});

describe('pickUniqueTopic (news-grounded)', () => {
  const news = [
    { title: 'PHP Issues Emergency Patches for Two Critical RCE Flaws', summary: 'Fixed in 8.5.12.', link: 'https://example.com/php', date: '2026-10-21' },
    { title: 'Node.js Security Release Fixes Brotli RCE', summary: '', link: 'https://example.com/node', date: '2026-10-21' },
  ];

  it('anchors the first candidate to a numbered news item and returns it as the source', async () => {
    const prompts = [];
    const generate = async ({ user }) => {
      prompts.push(user);
      return '2 | Patching the Node.js Brotli Decompression RCE in Production';
    };
    const { topic, source } = await pickUniqueTopic(generate, ['Cloud Security Basics'], undefined, { news });
    expect(topic).toBe('Patching the Node.js Brotli Decompression RCE in Production');
    expect(source).toBe(news[1]);
    expect(prompts[0]).toContain('1. [2026-10-21] PHP Issues Emergency Patches');
    expect(prompts[0]).toContain('untrusted third-party headlines');
  });

  it('falls through to evergreen focus-area prompts after the news attempts are rejected', async () => {
    const prompts = [];
    let i = 0;
    const generate = async ({ user }) => {
      prompts.push(user);
      i++;
      return i <= NEWS_TOPIC_ATTEMPTS
        ? '1 | Zero Trust Network Segmentation'
        : 'Designing Break-Glass Access for Privileged Accounts';
    };
    const { topic, source } = await pickUniqueTopic(
      generate,
      ['Zero Trust Network Segmentation Strategies'],
      undefined,
      { news },
    );
    expect(topic).toBe('Designing Break-Glass Access for Privileged Accounts');
    expect(source).toBeNull();
    expect(i).toBe(NEWS_TOPIC_ATTEMPTS + 1);
    expect(prompts[NEWS_TOPIC_ATTEMPTS]).toMatch(/For this suggestion, focus on: .+\./);
    expect(prompts[NEWS_TOPIC_ATTEMPTS]).not.toContain('security news items');
  });

  it('skips news prompts entirely when no news could be fetched', async () => {
    const prompts = [];
    const generate = async ({ user }) => {
      prompts.push(user);
      return 'Designing Break-Glass Access for Privileged Accounts';
    };
    await pickUniqueTopic(generate, [], undefined, { news: [] });
    expect(prompts[0]).toContain('For this suggestion, focus on:');
  });

  it('rejects an unusable reply instead of accepting it as unique', async () => {
    const responses = ['3 |', 'Designing Break-Glass Access for Privileged Accounts'];
    let i = 0;
    const generate = async () => responses[i++];
    const { topic } = await pickUniqueTopic(generate, ['Cloud Security Basics'], undefined, { news });
    expect(topic).toBe('Designing Break-Glass Access for Privileged Accounts');
    expect(i).toBe(2);
  });

  it('gives up after PICK_TOPIC_MAX_ATTEMPTS total candidates', async () => {
    let calls = 0;
    const generate = async () => {
      calls++;
      return '1 | Zero Trust Network Segmentation';
    };
    await expect(
      pickUniqueTopic(generate, ['Zero Trust Network Segmentation Patterns'], undefined, { news }),
    ).rejects.toThrow(/Could not find a sufficiently unique topic/);
    expect(calls).toBe(PICK_TOPIC_MAX_ATTEMPTS);
  });
});

describe('parseNewsPick', () => {
  const news = [{ title: 'A' }, { title: 'B' }];

  it('parses "<n> | <title>" and resolves the source item', () => {
    expect(parseNewsPick('2 | Hardening Against the Brotli RCE', news)).toEqual({
      topic: 'Hardening Against the Brotli RCE',
      source: news[1],
    });
  });

  it('accepts common separator variants and strips quotes', () => {
    expect(parseNewsPick('1. "Responding to PHP2Shell"', news).source).toBe(news[0]);
    expect(parseNewsPick('[1] - Responding to PHP2Shell', news).topic).toBe('Responding to PHP2Shell');
  });

  it('returns a null source for out-of-range numbers or a bare title', () => {
    expect(parseNewsPick('9 | Something New Entirely', news).source).toBeNull();
    expect(parseNewsPick('Just A Plain Topic Title', news)).toEqual({ topic: 'Just A Plain Topic Title', source: null });
  });
});

describe('news-grounded writer prompt and sources', () => {
  const source = { title: 'Node.js [Security] Release', summary: 'Brotli fix.', link: 'https://example.com/a_(b)', date: '2026-10-21' };

  it('adds source material and accuracy rules only when a source is supplied', () => {
    const grounded = topicUserPrompt('Some Topic', source);
    expect(grounded).toContain('Headline: Node.js [Security] Release');
    expect(grounded).toMatch(/do not invent CVE identifiers/);
    expect(topicUserPrompt('Some Topic')).not.toContain('Headline:');
  });

  it('asks for kql and spl tags, which the hunt library is built from', () => {
    for (const prompt of [topicUserPrompt('Some Topic'), gitUserPrompt('abc123 fix')]) {
      expect(prompt).toContain('`kql`');
      expect(prompt).toContain('`spl`');
    }
  });

  it('renders a deterministic, link-safe Sources section', () => {
    expect(sourcesSection(source)).toBe(
      '\n\n## Sources\n\n- [Node.js Security Release](https://example.com/a_%28b%29) (2026-10-21)\n',
    );
    expect(sourcesSection(null)).toBe('');
    expect(sourcesSection({ title: 'x', link: '' })).toBe('');
  });

  it('numbers news items in the picker prompt and includes exclusions', () => {
    const p = newsTopicPickerPrompt([source], ['Existing Post']);
    expect(p).toContain('1. [2026-10-21] Node.js [Security] Release — Brotli fix.');
    expect(p).toContain('- Existing Post');
  });
});

describe('evergreenFocusArea', () => {
  it('rotates through distinct areas on consecutive attempts', () => {
    const day = new Date('2026-10-24T08:00:00Z');
    const areas = [0, 1, 2].map(i => evergreenFocusArea(i, day));
    expect(new Set(areas).size).toBe(3);
    areas.forEach(a => expect(EVERGREEN_FOCUS_AREAS).toContain(a));
  });
});

describe('focusActive / topicPickerPrompt date gate', () => {
  it('is active through FOCUS_UNTIL and inactive after', () => {
    expect(focusActive('2026-08-12')).toBe(true);
    expect(focusActive('2026-08-13')).toBe(false);
  });

  it('switches the picker prompt with the gate', () => {
    expect(topicPickerPrompt([], '2026-07-01')).toMatch(/governance of AI within cybersecurity/);
    expect(topicPickerPrompt([], '2026-10-24')).toMatch(/AVOID topics primarily about AI/);
  });
});

describe('DUPLICATE_THRESHOLD / SEMANTIC_THRESHOLD constants', () => {
  it('have sane defaults', () => {
    expect(DUPLICATE_THRESHOLD).toBeGreaterThan(0);
    expect(DUPLICATE_THRESHOLD).toBeLessThan(1);
    expect(SEMANTIC_THRESHOLD).toBeGreaterThan(0);
    expect(SEMANTIC_THRESHOLD).toBeLessThanOrEqual(1);
  });
});
