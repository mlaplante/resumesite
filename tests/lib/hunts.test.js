import { describe, it, expect } from 'vitest';

import {
  extractCves,
  extractHunts,
  findUnlabeledQueries,
  kqlTables,
  labelQueryFences,
  plainText,
  splIndexes,
} from '../../blog-src/src/utils/hunts.ts';
import {
  EMPTY_FILTER,
  describeHunts,
  filterFromParams,
  filterToSearch,
  matchesHunt,
  searchTerms,
} from '../../blog-src/src/utils/huntSearch.ts';

const fence = (info, code, ticks = '```') => `${ticks}${info}\n${code}\n${ticks}`;

describe('extractHunts', () => {
  it('takes KQL and SPL blocks and skips other languages', () => {
    const body = [
      fence('kql', 'SigninLogs\n| take 5'),
      fence('kusto', 'AuditLogs\n| take 5'),
      fence('spl', 'index=vpn'),
      fence('bash', 'grep index=vpn'),
      fence('powershell', 'Get-Process'),
    ].join('\n\n');
    expect(extractHunts(body).hunts.map((h) => h.lang)).toEqual(['kql', 'kql', 'spl']);
  });

  it('recognizes an untagged query but not a pseudo-query or an opted-out block', () => {
    const spl = 'index=web host=app*\n| stats count by clientip';
    expect(extractHunts(fence('', spl)).hunts[0].lang).toBe('spl');
    expect(extractHunts(fence('text', spl)).hunts[0].lang).toBe('spl');
    expect(extractHunts(fence('', 'DeviceEvents\n| where A == 1')).hunts[0].lang).toBe('kql');
    expect(extractHunts(fence('plaintext', spl)).hunts).toEqual([]);
    expect(extractHunts(fence('', 'Get-Process | Where-Object CPU')).hunts).toEqual([]);
    expect(extractHunts(fence('', 'src IN (<gateway>)\n| stats count by dst')).hunts).toEqual([]);
    expect(extractHunts(fence('', 'index=web')).hunts).toEqual([]);
  });

  it('keeps the query text exactly, including inline SPL comments', () => {
    const query = 'index=firewall  ```your NSIP list```\n\n  NOT dest_port IN (53,123)\n| sort - count';
    expect(extractHunts(fence('spl', query)).hunts[0].query).toBe(query);
  });

  it('removes only the list indent from a fence inside a list item', () => {
    const body = '- Try this:\n\n  ```kql\n  T\n    | take 1\n  ```';
    expect(extractHunts(body).hunts[0].query).toBe('T\n  | take 1');
  });

  it('records the heading, its position, and the introducing paragraph', () => {
    const body = [
      '## First',
      'Unrelated.',
      '### Hunt 1: `w3wp.exe` shells ###',
      'An earlier paragraph.',
      'The worker process **rarely** does this. See [the docs](https://example.com):',
      fence('kql', 'T\n| take 1'),
      fence('kql', 'U\n| take 1'),
    ].join('\n\n');
    const { hunts, headingCount } = extractHunts(body);
    expect(headingCount).toBe(2);
    expect(hunts[0]).toMatchObject({
      heading: 'Hunt 1: w3wp.exe shells',
      headingIndex: 1,
      lead: 'The worker process rarely does this. See the docs:',
    });
    expect(hunts[1].lead).toBe('');
  });

  it('uses a list item as the introduction only when it ends with a colon', () => {
    const block = fence('kql', 'T\n| take 1');
    expect(extractHunts(`- One\n- Two, like so:\n\n${block}`).hunts[0].lead).toBe('Two, like so:');
    expect(extractHunts(`- One\n- Two\n\n${block}`).hunts[0].lead).toBe('');
  });

  it('ignores headings inside other code blocks', () => {
    const body = `## Real\n\n${fence('bash', '# a comment')}\n\n${fence('spl', 'index=a')}`;
    expect(extractHunts(body)).toMatchObject({ headingCount: 1, hunts: [{ heading: 'Real' }] });
  });

  it('returns nothing for a post without queries', () => {
    expect(extractHunts('## Hi\n\nText.')).toEqual({ hunts: [], headingCount: 1 });
  });
});

describe('kqlTables', () => {
  it('finds tables in statements, let bodies, unions, and joins', () => {
    expect(kqlTables('SigninLogs\n| take 1')).toEqual(['SigninLogs']);
    expect(kqlTables('let a = AuditLogs\n    | take 1;\nSigninLogs | join a on X')).toEqual([
      'AuditLogs',
      'SigninLogs',
    ]);
    expect(kqlTables('union isfuzzy=true\n  (TableA | take 1),\n  (TableB | take 1)')).toEqual(['TableA', 'TableB']);
    expect(kqlTables('union TableA, TableB\n| take 1')).toEqual(['TableA', 'TableB']);
    expect(kqlTables('EmailUrlInfo\n| join kind=inner (EmailEvents | project Id) on Id')).toEqual([
      'EmailUrlInfo',
      'EmailEvents',
    ]);
  });

  it('is not fooled by let names, comments, strings, or trailing columns', () => {
    expect(kqlTables('let hosts = T\n| distinct Id;\nhosts\n| take 1')).toEqual(['T']);
    expect(kqlTables('// Old | query\nT   // note\n| where P has @"\\x\\" and Q == "(Fake | a)"')).toEqual(['T']);
    expect(kqlTables('T\n| project A,\n    B\n| order by A')).toEqual(['T']);
  });
});

describe('splIndexes', () => {
  it('lists each index once', () => {
    expect(splIndexes('(index=firewall a=1) OR (index="dns" b=2) OR index=dns')).toEqual([
      'index=firewall',
      'index=dns',
    ]);
  });
});

describe('query labels', () => {
  const kql = 'let t = 1d;\nSigninLogs\n| where TimeGenerated > ago(t)';
  const spl = 'index=vpn\n| stats count by user';
  const pseudo = 'src IN (<gateway>)\n| stats count by dst';

  it('labels clear KQL and SPL and leaves every other byte alone', () => {
    const post = (a, b) =>
      ['Intro.', fence(a, kql), '- Item:', `  ${'```'}${b}\n  ${spl}\n  ${'```'}`, fence('', pseudo), fence('bash', spl)].join('\n\n');
    expect(labelQueryFences(post('', 'text'))).toBe(post('kql', 'spl'));
  });

  it('does not touch a post that is already labeled', () => {
    const post = [fence('kql', kql), fence('spl', spl), fence('', 'plain output')].join('\n\n');
    expect(labelQueryFences(post)).toBe(post);
    expect(findUnlabeledQueries(post)).toEqual([]);
  });

  it('reports the line of each unlabeled block that looks like a query', () => {
    const post = ['Intro.', fence('', pseudo), fence('text', kql), fence('plaintext', pseudo)].join('\n');
    expect(findUnlabeledQueries(post)).toEqual([2, 6]);
  });
});

describe('plainText and extractCves', () => {
  it('drops markup but keeps code characters', () => {
    expect(plainText('**Bold** and *soft* `_time * 2` [x](https://e.com/a)')).toBe('Bold and soft _time * 2 x');
  });
  it('dedupes CVE ids', () => {
    expect(extractCves('CVE-2026-1234, cve-2026-1234 and CVE-2026-99999')).toEqual(['CVE-2026-1234', 'CVE-2026-99999']);
  });
});

describe('hunt search', () => {
  const hunt = {
    lang: 'kql',
    sources: ['DeviceNetworkEvents'],
    topics: ['ntlm', 'windows-security'],
    haystack: 'outlook reaching out over smb devicenetworkevents | where remoteport == 445',
  };
  const filter = (over) => ({ ...EMPTY_FILTER, ...over });

  it('matches every word in any order, and quoted phrases as written', () => {
    expect(matchesHunt(hunt, filter({ q: 'SMB  Outlook' }))).toBe(true);
    expect(matchesHunt(hunt, filter({ q: 'outlook webdav' }))).toBe(false);
    expect(matchesHunt(hunt, filter({ q: '"remoteport == 445"' }))).toBe(true);
    expect(matchesHunt(hunt, filter({ q: '"smb over"' }))).toBe(false);
    expect(searchTerms(' a "b c" "d ')).toEqual(['a', 'b c', 'd']);
  });

  it('combines language, source, and topic', () => {
    expect(matchesHunt(hunt, EMPTY_FILTER)).toBe(true);
    expect(matchesHunt(hunt, filter({ lang: 'spl' }))).toBe(false);
    expect(matchesHunt(hunt, filter({ lang: 'kql', source: 'DeviceNetworkEvents', topic: 'ntlm' }))).toBe(true);
    expect(matchesHunt(hunt, filter({ source: 'SigninLogs' }))).toBe(false);
    expect(matchesHunt(hunt, filter({ topic: 'linux' }))).toBe(false);
  });

  it('round-trips the filter through the URL and rejects unknown languages', () => {
    const f = { q: 'a & b', lang: 'spl', source: 'index=dns', topic: 'vpn-security' };
    expect(filterFromParams(new URLSearchParams(filterToSearch(f)))).toEqual(f);
    expect(filterToSearch(EMPTY_FILTER)).toBe('');
    expect(filterFromParams(new URLSearchParams('lang=sql')).lang).toBe('all');
  });

  it('describes the result count', () => {
    expect(describeHunts(0, 87)).toBe('No queries match.');
    expect(describeHunts(1, 87)).toBe('1 of 87 queries');
    expect(describeHunts(87, 87)).toBe('87 queries');
  });
});
