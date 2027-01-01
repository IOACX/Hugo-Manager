import type { PostSummary } from '../contracts.ts';
import { articleMonth, isArticle } from '../writing.ts';

export interface WritingWorkspace {
  articleId: string;
  search: string;
  tag: string;
  year: string;
  month: string;
  draftOnly: boolean;
  viewMode: 'edit' | 'split' | 'preview';
  hideArticleList: boolean;
  hideEditorHeader: boolean;
  hideWritingArea: boolean;
}

export function defaultWritingWorkspace(wide: boolean): WritingWorkspace {
  return { articleId: '', search: '', tag: '', year: '', month: '', draftOnly: false,
    viewMode: wide ? 'split' : 'edit', hideArticleList: false, hideEditorHeader: false, hideWritingArea: false };
}

export function normalizeWorkspaceRoot(root: string) {
  return /^(?:[a-z]:[/\\]|[/\\]{2})/i.test(root) ? root.replaceAll('\\', '/').toLowerCase() : root;
}

function workspaceKey(root: string) {
  return 'writing-workspace:' + normalizeWorkspaceRoot(root);
}

export function loadWritingWorkspace(storage: Pick<Storage, 'getItem'> | undefined, root: string, fallback: WritingWorkspace): WritingWorkspace {
  try {
    const saved: Partial<WritingWorkspace> | null = JSON.parse(storage?.getItem(workspaceKey(root)) ?? 'null');
    if (!saved || typeof saved !== 'object') return fallback;
    const next = { ...fallback };
    for (const key of ['articleId', 'search', 'tag', 'year', 'month'] as const) {
      const value = saved[key];
      if (typeof value === 'string') next[key] = value;
    }
    for (const key of ['draftOnly', 'hideArticleList', 'hideEditorHeader', 'hideWritingArea'] as const) {
      const value = saved[key];
      if (typeof value === 'boolean') next[key] = value;
    }
    if (saved.viewMode === 'edit' || saved.viewMode === 'split' || saved.viewMode === 'preview') next.viewMode = saved.viewMode;
    return next;
  } catch { return fallback; }
}

export function saveWritingWorkspace(storage: Pick<Storage, 'setItem'> | undefined, root: string, state: WritingWorkspace) {
  try { storage?.setItem(workspaceKey(root), JSON.stringify(state)); }
  catch { /* writing remains available when local storage is inaccessible */ }
}

export function validateWritingWorkspace(state: WritingWorkspace, posts: PostSummary[]): WritingWorkspace {
  const articles = posts.filter(isArticle);
  const dates = articles.map(item => articleMonth(item.fields.date));
  const year = state.year && dates.some(date => date.startsWith(state.year + '-')) ? state.year : '';
  const month = dates.some(date => (!year || date.startsWith(year + '-')) && date.slice(5) === state.month) ? state.month : '';
  const tag = articles.some(item => item.fields.tags.includes(state.tag)) ? state.tag : '';
  const articleId = articles.some(item => item.id === state.articleId && !item.problem) ? state.articleId : '';
  return { ...state, year, month, tag, articleId };
}
