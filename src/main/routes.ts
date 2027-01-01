import { parse } from 'csv-parse/sync';
import { command } from './command.ts';
import { projectPath } from './files.ts';

interface ListedPage {
  path?: string;
  permalink?: string;
  kind?: string;
  section?: string;
  draft?: string;
}

const listRows = (csv: string): ListedPage[] => parse(csv, { columns: true, bom: true, skip_empty_lines: true });
const contentPath = (path?: string) => path?.replaceAll('\\', '/').replace(/^\.\//, '') ?? '';

export function themeArticleUrls(csv: string, home: string, article: string) {
  const origin = new URL(home).origin;
  const rows = listRows(csv).filter(row => {
    const path = contentPath(row.path);
    return path.startsWith('content/') && !/\/_index\.md$/i.test(path) && (!row.kind || row.kind === 'page') &&
      (path === 'content/' + article || /^content\/posts?\//i.test(path) || /^posts?$/i.test(row.section ?? ''));
  });
  rows.sort((a, b) => Number(contentPath(b.path) === 'content/' + article) - Number(contentPath(a.path) === 'content/' + article) ||
    Number(a.draft === 'true') - Number(b.draft === 'true'));
  const urls = new Set<string>();
  for (const row of rows) {
    try {
      const url = new URL(row.permalink ?? '');
      if (url.origin === origin && url.href !== home) urls.add(url.href);
    } catch { /* ignore unusable URLs */ }
  }
  return [...urls];
}

export function permalinkFromList(csv: string, id: string): string {
  return listRows(csv).find(row => contentPath(row.path) === 'content/' + id)?.permalink ?? '';
}

export function permalinksFromList(csv: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of listRows(csv)) {
    const path = contentPath(row.path);
    if (!path.startsWith('content/') || !row.permalink) continue;
    const id = path.slice('content/'.length);
    if (id) result[id] = row.permalink;
  }
  return result;
}

export async function postPermalink(root: string, hugo: string, id: string) {
  await projectPath(root, 'content/' + id);
  return (await postPermalinks(root, hugo))[id] ?? '';
}

export async function postPermalinks(root: string, hugo: string) {
  const output = await command(hugo, ['list', 'all', '--environment', 'production', '--noBuildLock', '--logLevel', 'error'], root);
  return permalinksFromList(output);
}
