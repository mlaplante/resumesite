// Pure logic behind the hunt library's search box and filters
// (pages/hunts.astro). DOM-free, like utils/search.ts, so
// tests/lib/hunts.test.js can exercise it in plain Node.

export interface HuntFilter {
  q: string;
  lang: string; // 'all' | 'kql' | 'spl'
  source: string; // '' = any
  topic: string; // '' = any
}

export interface SearchableHunt {
  lang: string;
  sources: string[];
  topics: string[];
  // Everything searchable, already lowercased.
  haystack: string;
}

export const EMPTY_FILTER: HuntFilter = { q: '', lang: 'all', source: '', topic: '' };

// Words are matched independently, so "outlook smb" finds a query with both in
// any order; "quoted text" is matched as one phrase.
export function searchTerms(query: string): string[] {
  return [...query.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)]
    .map((m) => (m[1] ?? m[2].replaceAll('"', '')).trim())
    .filter(Boolean);
}

export function matchesHunt(hunt: SearchableHunt, filter: HuntFilter): boolean {
  if (filter.lang !== 'all' && hunt.lang !== filter.lang) return false;
  if (filter.source && !hunt.sources.includes(filter.source)) return false;
  if (filter.topic && !hunt.topics.includes(filter.topic)) return false;
  return searchTerms(filter.q).every((term) => hunt.haystack.includes(term));
}

export function describeHunts(shown: number, total: number): string {
  if (shown === 0) return 'No queries match.';
  if (shown === total) return `${total} queries`;
  return `${shown} of ${total} queries`;
}

// The active filter lives in the URL, so a filtered view can be bookmarked or
// sent to someone.
export function filterFromParams(params: URLSearchParams): HuntFilter {
  const lang = params.get('lang') ?? '';
  return {
    q: params.get('q') ?? '',
    lang: lang === 'kql' || lang === 'spl' ? lang : 'all',
    source: params.get('source') ?? '',
    topic: params.get('topic') ?? '',
  };
}

export function filterToSearch(filter: HuntFilter): string {
  const params = new URLSearchParams();
  if (filter.q.trim()) params.set('q', filter.q.trim());
  if (filter.lang !== 'all') params.set('lang', filter.lang);
  if (filter.source) params.set('source', filter.source);
  if (filter.topic) params.set('topic', filter.topic);
  const search = params.toString();
  return search ? `?${search}` : '';
}
