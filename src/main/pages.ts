import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isMap, isSeq, parseDocument, stringify, YAMLMap, type YAMLSeq } from 'yaml';
import type { FriendList, SpecialPage } from '../contracts.ts';
import { digest, projectPath, readOptional, replaceFile } from './files.ts';
import { listPosts, loadPost } from './posts.ts';

export async function trashPage(root: string, id: string, version: string, recycle: (file: string) => Promise<void>) {
  if (!id.toLowerCase().endsWith('.md')) throw new Error('请选择 Markdown 页面文件。');
  if (id.startsWith('posts/') && !id.endsWith('/_index.md')) throw new Error('请在文章列表中删除文章。');
  const file = await projectPath(root, 'content/' + id);
  if (digest(await readFile(file, 'utf8')) !== version) throw new Error('页面已被外部修改，请重新加载后再删除。');
  await recycle(file);
}

export const pageTemplates = {
  about: { title: '关于', id: 'about.md', body: '\n介绍一下你和你的博客。\n' },
  friends: { title: '友情链接', id: 'friends.md', layout: 'friends', body: '\n{{< friendsLink >}}\n' },
  archives: { title: '归档', id: 'archives/_index.md', layout: 'archives', body: '\n' }
};

export async function createPage(root: string, kind: SpecialPage) {
  if (!Object.hasOwn(pageTemplates, kind)) throw new Error('未知的页面模板。');
  const { title, id, body, ...metadata } = pageTemplates[kind];
  const entries = await listPosts(root);
  if (entries.some(page => [id, kind + '.md', kind + '/index.md', kind + '/_index.md'].includes(page.id))) {
    throw new Error('此页面已存在，可以在页面列表中打开。');
  }
  const file = await projectPath(root, 'content/' + id);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, '---\n' + stringify({ title, date: new Date().toISOString(), draft: true, ...metadata }) + '---\n' + body,
    { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error('此页面已存在。');
    throw error;
  });
  return loadPost(root, id);
}

async function readFriends(root: string) {
  const file = await projectPath(root, 'data/friends.yml');
  const source = await readOptional(file);
  const doc = parseDocument(source || '[]\n');
  if (doc.errors.length || !isSeq(doc.contents) || doc.contents.items.some(item => !isMap(item))) {
    throw new Error('data/friends.yml 必须是 YAML 链接列表，请先修正文件格式。');
  }
  return { source, file, doc, items: doc.contents as unknown as YAMLSeq<YAMLMap<string, unknown>> };
}

const keys = ['name', 'url', 'desc'] as const;

export async function getFriends(root: string): Promise<FriendList> {
  const { source, items } = await readFriends(root);
  return { version: digest(source), entries: items.items.map((item, index) => {
    if (!isMap(item)) throw new Error('无效的友情链接。');
    const image = item.get('image') ?? item.get('avatar') ?? '';
    return { index, name: String(item.get('name') ?? ''), url: String(item.get('url') ?? ''),
      desc: String(item.get('desc') ?? ''), image: String(image), tag: String(item.get('tag') ?? '') };
  }) };
}

function isWebAddress(value: string) {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
}

export async function saveFriends(root: string, list: FriendList): Promise<FriendList> {
  const { source, file, doc, items } = await readFriends(root);
  if (digest(source) !== list.version) throw new Error('友情链接已被外部修改，请重新加载。');
  const used = new Set<number>();
  let changed = items.items.length !== list.entries.length;
  const next = list.entries.map((entry, index) => {
    const name = entry.name.trim();
    const url = entry.url.trim();
    if (!name || !isWebAddress(url)) throw new Error('第 ' + (index + 1) + ' 项需要名称及有效的 HTTP 或 HTTPS 地址。');
    const existing = entry.index === null ? null : items.items[entry.index];
    if (entry.index !== null && (!isMap(existing) || used.has(entry.index))) throw new Error('友情链接列表已变更，请重新加载。');
    if (entry.index !== null) used.add(entry.index);
    const item = existing ?? new YAMLMap<string, unknown>(doc.schema);
    if (entry.index !== index) changed = true;
    for (const key of keys) {
      const value = entry[key].trim();
      if (String(item.get(key) ?? '') !== value) {
        item.set(key, value);
        changed = true;
      }
    }
    const imageKey = !item.has('image') && item.has('avatar') ? 'avatar' : 'image';
    const imageValue = entry.image.trim();
    if (String(item.get(imageKey) ?? '') !== imageValue) {
      item.set(imageKey, imageValue);
      changed = true;
    }
    const tagValue = (entry.tag ?? '').trim();
    if (tagValue) {
      if (String(item.get('tag') ?? '') !== tagValue) {
        item.set('tag', tagValue);
        changed = true;
      }
    } else if (item.has('tag')) {
      item.delete('tag');
      changed = true;
    }
    return item;
  });
  if (changed) {
    items.items = next;
    const updated = doc.toString({ lineWidth: 0 });
    await replaceFile(file, source.includes('\r\n') ? updated.replace(/\n/g, '\r\n') : updated, source);
  }
  return getFriends(root);
}
