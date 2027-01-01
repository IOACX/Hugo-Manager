import MarkdownIt from 'markdown-it';
import type { PostSummary } from './contracts.ts';

export const isArticle = (item: PostSummary) => item.id.startsWith('posts/') && !item.id.endsWith('/_index.md');
export const articleMonth = (date: string) => /^\d{4}-(?:0[1-9]|1[0-2])/.exec(date)?.[0] ?? '';

export function formatWebPath(permalink?: string, fallbackUrl?: string): string {
  const raw = (permalink ?? '').trim();
  if (raw) {
    try {
      const url = new URL(raw);
      try { return decodeURI(url.pathname) || '/'; }
      catch { return url.pathname || '/'; }
    } catch {
      if (/^\/(?!\/)/.test(raw)) return raw;
    }
  }
  const custom = (fallbackUrl ?? '').trim();
  if (custom && /^\/(?!\/)/.test(custom) && !/[\\\u0000-\u0020#]/.test(custom)) return custom;
  return '';
}

export interface TaxonomyEntry<T extends PostSummary = PostSummary> {
  name: string;
  count: number;
  draftCount: number;
  posts: T[];
}

export interface TaxonomySummary<T extends PostSummary = PostSummary> {
  categories: TaxonomyEntry<T>[];
  tags: TaxonomyEntry<T>[];
  uncategorized: T[];
  untagged: T[];
}

export function summarizeTaxonomies<T extends PostSummary>(items: T[]): TaxonomySummary<T> {
  const build = (key: 'categories' | 'tags') => {
    const buckets = new Map<string, T[]>();
    const missing: T[] = [];
    for (const item of items) {
      const values = [...new Set(item.fields[key].map(value => value.trim()).filter(Boolean))];
      if (!values.length) {
        missing.push(item);
        continue;
      }
      for (const value of values) {
        const list = buckets.get(value);
        if (list) list.push(item);
        else buckets.set(value, [item]);
      }
    }
    const entries: TaxonomyEntry<T>[] = [...buckets.entries()]
      .map(([name, posts]) => ({
        name,
        count: posts.length,
        draftCount: posts.filter(post => post.fields.draft).length,
        posts
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
    return { entries, missing };
  };
  const categories = build('categories');
  const tags = build('tags');
  return {
    categories: categories.entries,
    tags: tags.entries,
    uncategorized: categories.missing,
    untagged: tags.missing
  };
}

export function filterArticles<T extends PostSummary>(items: T[], filters: {
  search: string; tag: string; year: string; month: string; draftOnly: boolean;
}) {
  const query = filters.search.trim().toLocaleLowerCase();
  return items.filter(item => {
    const { fields, id } = item;
    const date = articleMonth(fields.date);
    const haystack = [fields.title, fields.description ?? '', id, ...fields.tags].join(' ').toLocaleLowerCase();
    return haystack.includes(query) && (!filters.draftOnly || fields.draft) &&
      (!filters.tag || fields.tags.includes(filters.tag)) &&
      (!filters.year || date.startsWith(filters.year + '-')) &&
      (!filters.month || date.slice(5) === filters.month);
  });
}

export function localPreviewImage(src: string, id = '') {
  if (!src || /^(?:https?:)?\/\//i.test(src) || /^[a-z][a-z\d+.-]*:/i.test(src)) return src;
  const path = src.split(/[?#]/, 1)[0];
  if (!path) return src;
  const base = id.split('/').slice(0, -1).join('/');
  const relative = new URL(path, 'https://preview.invalid/content/' + (base ? base + '/' : '')).pathname;
  const file = path.startsWith('/') ? 'static' + path : relative.startsWith('/content/') ? relative.slice(1) : '';
  if (!file) return '';
  try { return 'hugo-media://static/' + encodeURIComponent(decodeURIComponent(file)); }
  catch { return ''; }
}

export function coverPreviewSources(value: string, id: string) {
  const source = value.trim();
  if (!source) return [];
  if (/^(?:https?:)?\/\//i.test(source)) {
    try {
      const url = new URL(source, 'https://preview.invalid');
      return !url.username && !url.password ? [url.href] : [];
    } catch { return []; }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(source)) return [];
  try {
    const primary = localPreviewImage(source, id);
    const fallback = source.startsWith('/') ? '' : localPreviewImage('/' + source.replace(/^(?:\.\/)+/, ''), id);
    return [...new Set([primary, fallback].filter(Boolean))];
  } catch { return []; }
}

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: false });
const markdownWithHtml = new MarkdownIt({ html: true, linkify: true, breaks: false });
for (const engine of [markdown, markdownWithHtml]) {
  engine.core.ruler.after('inline', 'task_markers', state => {
    for (let index = 0; index < state.tokens.length; index++) {
      if (state.tokens[index].type !== 'list_item_open' || state.tokens[index + 1]?.type !== 'paragraph_open') continue;
      const first = state.tokens[index + 2]?.children?.[0];
      if (first?.type === 'text') first.content = first.content.replace(/^\[([ xX])\](?=\s)/, (_match, value) => value === ' ' ? '☐' : '☑');
    }
  });
  const renderImage = engine.renderer.rules.image!;
  engine.renderer.rules.image = (tokens, index, options, env: { id?: string }, renderer) => {
    const token = tokens[index];
    token.attrSet('src', localPreviewImage(token.attrGet('src') ?? '', env.id));
    token.attrSet('loading', 'lazy');
    return renderImage(tokens, index, options, env, renderer);
  };
}

export const previewMarkup = (text: string, id = '') => markdown.render(text, { id });

// Only use this output after sanitizing it in the renderer.
export const previewMarkupWithHtml = (text: string, id = '') => markdownWithHtml.render(text, { id });

export const parseArticleMarkdown = (text: string) => markdownWithHtml.parse(text, {});

export function truncateText(text: string, maxLength = 160) {
  const chars = Array.from(text.trim());
  if (maxLength <= 0 || chars.length <= maxLength) return chars.join('');
  return chars.slice(0, maxLength).join('').trimEnd() + '…';
}

export function extractArticleSummary(body: string, maxLength = 160) {
  const cleaned = body
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\{\{[<%][\s\S]*?[%>]\}\}/g, ' ')
    .replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S+.*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '')
    .replace(/^[ \t]*(?:[-*_]{3,}|(?:\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?))[ \t]*$/gm, ' ')
    .replace(/[`*_~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateText(cleaned, maxLength);
}

export function articleSummaryPreview(description: string | undefined, body: string, maxLength = 200) {
  const custom = (description ?? '').trim();
  if (custom) {
    const chars = Array.from(custom);
    return {
      text: truncateText(custom, maxLength),
      fullLength: chars.length,
      truncated: chars.length > maxLength,
      source: 'custom' as const
    };
  }
  const auto = extractArticleSummary(body, maxLength);
  return {
    text: auto,
    fullLength: Array.from(auto).length,
    truncated: false,
    source: 'auto' as const
  };
}

export type HeadingItem = {
  line: number;
  level: number;
  text: string;
};

export type HeadingIssueKind = 'h1' | 'start' | 'skip';

export type HeadingIssue = {
  line: number;
  level: number;
  expectedMax: number;
  text: string;
  kind: HeadingIssueKind;
};

export type HeadingCheckResult = {
  headings: HeadingItem[];
  issues: HeadingIssue[];
};

const ATX_HEADING_RE = /^([ \t]{0,3})(#{1,6})([ \t]+|$)(.*)$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const PRE_OPEN_RE = /<pre(?:\s[^>]*)?>/i;
const PRE_CLOSE_RE = /<\/pre>/i;

function parseHeadingText(raw: string) {
  return raw.replace(/[ \t]+#+[ \t]*$/, '').trim();
}

export function checkHeadingHierarchy(body: string): HeadingCheckResult {
  const lines = body.split(/\r?\n/);
  const headings: HeadingItem[] = [];
  const issues: HeadingIssue[] = [];

  let activeFenceChar = '';
  let activeFenceLen = 0;
  let inHtmlPre = false;
  let lastLevel = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const fence = line.match(FENCE_RE);
    if (fence && !inHtmlPre) {
      const marker = fence[1];
      if (!activeFenceChar) {
        activeFenceChar = marker[0];
        activeFenceLen = marker.length;
      } else if (marker[0] === activeFenceChar && marker.length >= activeFenceLen && /^[ \t]*$/.test(line.slice(fence[0].length))) {
        activeFenceChar = '';
        activeFenceLen = 0;
      }
      continue;
    }
    if (activeFenceChar) continue;

    if (!inHtmlPre && PRE_OPEN_RE.test(line)) {
      if (!PRE_CLOSE_RE.test(line)) inHtmlPre = true;
      continue;
    }
    if (inHtmlPre) {
      if (PRE_CLOSE_RE.test(line)) inHtmlPre = false;
      continue;
    }

    const match = line.match(ATX_HEADING_RE);
    if (!match) continue;
    const level = match[2].length;
    const text = parseHeadingText(match[4]);
    const lineNo = idx + 1;
    headings.push({ line: lineNo, level, text });

    if (level === 1) {
      issues.push({ line: lineNo, level, expectedMax: 2, text, kind: 'h1' });
      lastLevel = Math.max(lastLevel, 2);
      continue;
    }

    if (lastLevel === 0) {
      if (level > 2) {
        issues.push({ line: lineNo, level, expectedMax: 2, text, kind: 'start' });
      }
      lastLevel = level;
      continue;
    }

    if (level > lastLevel + 1) {
      issues.push({ line: lineNo, level, expectedMax: lastLevel + 1, text, kind: 'skip' });
    }
    lastLevel = level;
  }

  return { headings, issues };
}

export function fixHeadingHierarchy(body: string): string {
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = body.split(/\r?\n/);
  const { headings } = checkHeadingHierarchy(body);
  if (!headings.length) return body;

  const hasH1 = headings.some(item => item.level === 1);
  let activeFenceChar = '';
  let activeFenceLen = 0;
  let inHtmlPre = false;
  let lastLevel = 0;

  const updated = lines.map(line => {
    const fence = line.match(FENCE_RE);
    if (fence && !inHtmlPre) {
      const marker = fence[1];
      if (!activeFenceChar) {
        activeFenceChar = marker[0];
        activeFenceLen = marker.length;
      } else if (marker[0] === activeFenceChar && marker.length >= activeFenceLen && /^[ \t]*$/.test(line.slice(fence[0].length))) {
        activeFenceChar = '';
        activeFenceLen = 0;
      }
      return line;
    }
    if (activeFenceChar) return line;

    if (!inHtmlPre && PRE_OPEN_RE.test(line)) {
      if (!PRE_CLOSE_RE.test(line)) inHtmlPre = true;
      return line;
    }
    if (inHtmlPre) {
      if (PRE_CLOSE_RE.test(line)) inHtmlPre = false;
      return line;
    }

    const match = line.match(ATX_HEADING_RE);
    if (!match) return line;

    let nextLevel = hasH1 ? Math.min(6, match[2].length + 1) : match[2].length;
    if (nextLevel < 2) nextLevel = 2;

    if (lastLevel === 0) {
      if (nextLevel > 2) nextLevel = 2;
    } else if (nextLevel > lastLevel + 1) {
      nextLevel = lastLevel + 1;
    }
    lastLevel = nextLevel;

    const sep = match[3] || (match[4] ? ' ' : '');
    return `${match[1]}${'#'.repeat(nextLevel)}${sep}${match[4]}`;
  });

  return updated.join(eol);
}
