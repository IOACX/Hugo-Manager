import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import { isMap, isNode, parseDocument, Scalar, stringify } from 'yaml';
import type { Fields, Post, PostSummary } from '../contracts.ts';
import { localTimestamp } from '../date-time.ts';
import { digest, projectPath, replaceFile, toId, walk } from './files.ts';

const textField = (value: unknown) => typeof value === 'string' ? value : '';

const fieldsOf = (data: Record<string, unknown>): Fields => {
  const strings = (value: unknown) => Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [];
  const cover = data.cover;
  const description = data.description !== undefined && data.description !== null
    ? textField(data.description)
    : data.summary !== undefined && data.summary !== null
      ? textField(data.summary)
      : textField(data.excerpt);
  return {
    title: String(data.title ?? ''),
    date: String(data.date ?? ''),
    categories: strings(data.categories),
    tags: strings(data.tags),
    cover: typeof cover === 'string' ? cover : String((cover as { image?: unknown })?.image ?? ''),
    url: typeof data.url === 'string' ? data.url : '',
    description,
    draft: data.draft === true,
    lastmod: String(data.lastmod ?? data.lastMod ?? '')
  };
};

export function splitPost(source: string) {
  const opening = /^(\uFEFF?---[ \t]*)(\r?\n)/.exec(source);
  if (!opening) throw new Error('文章需要使用 YAML front matter。');
  const rest = source.slice(opening[0].length);
  const closing = /^---[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!closing) throw new Error('YAML front matter 缺少结束标记。');
  const header = rest.slice(0, closing.index);
  const doc = parseDocument(header);
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) {
    throw new Error('文章 YAML front matter 无法解析。');
  }
  return {
    opening: opening[0], closing: closing[0], eol: opening[2], header, doc,
    body: rest.slice(closing.index + closing[0].length),
    fields: fieldsOf(doc.toJS({ maxAliasCount: 50 }) ?? {})
  };
}

async function postPath(root: string, id: string) {
  if (!id.toLowerCase().endsWith('.md')) throw new Error('请选择 Markdown 文件。');
  return projectPath(root, 'content/' + id);
}

export async function listPosts(root: string): Promise<PostSummary[]> {
  const content = await projectPath(root, 'content');
  const files = (await walk(content)).filter(path => path.toLowerCase().endsWith('.md'));
  const posts = await Promise.all(files.map(async path => {
    const id = toId(content, path);
    try {
      return { id, fields: splitPost(await readFile(path, 'utf8')).fields };
    } catch (error) {
      return { id, fields: fieldsOf({ title: id }), problem: String((error as Error).message) };
    }
  }));
  return posts.sort((a, b) => b.fields.date.localeCompare(a.fields.date) || a.id.localeCompare(b.id));
}

export async function loadPost(root: string, id: string): Promise<Post> {
  const source = await readFile(await postPath(root, id), 'utf8');
  const { fields, body } = splitPost(source);
  return { id, fields, body: body.replace(/\r\n/g, '\n'), version: digest(source) };
}

export async function newPost(root: string, title: string, slug: string): Promise<Post> {
  title = title.trim();
  if (!title) throw new Error('请填写文章标题。');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 90) {
    throw new Error('文件名请使用小写字母、数字和连字符。');
  }
  const date = localTimestamp();
  const id = 'posts/' + date.slice(0, 10) + '-' + slug + '.md';
  const path = await postPath(root, id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, '---\n' + stringify({ title, date, draft: true }) + '---\n\n', { flag: 'wx' })
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new Error('今天已存在同名文章。');
      throw error;
    });
  return loadPost(root, id);
}

function descriptionTargetKey(doc: ReturnType<typeof parseDocument>) {
  if (doc.has('description')) return 'description';
  if (doc.has('summary')) return 'summary';
  if (doc.has('excerpt')) return 'excerpt';
  return 'description';
}

function editHeader(parsed: ReturnType<typeof splitPost>, values: Fields) {
  const { doc, fields, eol, header } = parsed;
  const patches: { start: number; end: number; text: string }[] = [];
  for (const key of ['title', 'date', 'lastmod', 'tags', 'categories', 'draft', 'cover', 'url', 'description'] as const) {
    if (values[key] === undefined || JSON.stringify(fields[key]) === JSON.stringify(values[key])) continue;
    const targetKey = key === 'description' ? descriptionTargetKey(doc)
      : key === 'lastmod' && !doc.has('lastmod') && doc.has('lastMod') ? 'lastMod' : key;
    const current = doc.get(targetKey, true);
    if (key === 'lastmod' && values.lastmod === '') {
      // Remove only the top-level YAML pair, preserving surrounding comments and line endings.
      const map = doc.contents;
      const pair = isMap(map) && !map.flow ? map.items.find(item => item.key instanceof Scalar && item.key.value === targetKey) : undefined;
      if (!pair || !(pair.key instanceof Scalar) || !pair.key.range || !(current instanceof Scalar) || !current.range) {
        throw new Error('无法安全移除更新时间，请检查文章的 YAML 字段。');
      }
      const start = header.lastIndexOf('\n', pair.key.range[0] - 1) + 1;
      patches.push({ start, end: current.range[2], text: '' });
      continue;
    }
    const useImageMap = key === 'cover' && isMap(current);
    const target = useImageMap ? current.get('image', true) : current;
    if (useImageMap && !(target instanceof Scalar && target.range)) {
      throw new Error('封面字段缺少可编辑的 image 值，请先在 Markdown 文件中补充。');
    }
    const formatted = JSON.stringify(values[key]);
    if (isNode(target) && target.range) {
      const [start, end] = target.range;
      const space = start > 0 && header[start - 1] === ':' ? ' ' : '';
      const trailingBreak = header.slice(start, end).endsWith('\n') ? eol : '';
      patches.push({ start, end, text: space + formatted + trailingBreak });
    } else if (doc.has(targetKey)) {
      throw new Error('字段 ' + targetKey + ' 缺少可编辑的值。');
    } else {
      patches.push({ start: header.length, end: header.length, text: targetKey + ': ' + formatted + eol });
    }
  }
  let result = header;
  for (const patch of patches.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, patch.start) + patch.text + result.slice(patch.end);
  }
  const checked = parseDocument(result);
  if (checked.errors.length) throw new Error('本次修改无法保留有效的 YAML，请检查文章字段。');
  return result;
}

export async function savePost(root: string, post: Post): Promise<Post> {
  const path = await postPath(root, post.id);
  const source = await readFile(path, 'utf8');
  if (digest(source) !== post.version) throw new Error('文章已被外部修改，请重新加载后再保存。');
  const parsed = splitPost(source);
  const fields = { ...post.fields };
  if (fields.lastmod !== undefined && fields.lastmod !== parsed.fields.lastmod && fields.lastmod !== '' &&
      (typeof fields.lastmod !== 'string' || !Number.isFinite(Date.parse(fields.lastmod)))) {
    throw new Error('更新时间无效，请重新选择。');
  }
  if (fields.url !== undefined && fields.url !== parsed.fields.url) {
    fields.url = fields.url.trim();
    if (fields.url && (!/^\/(?!\/)/.test(fields.url) || /[\\\u0000-\u0020#]/.test(fields.url))) {
      throw new Error('自定义网址路径必须以一个 / 开头，并且不能包含空白或 #。');
    }
  }
  if (!post.fields.title.trim() && parsed.fields.title.trim()) throw new Error('请填写文章标题。');
  const body = parsed.body.replace(/\r\n/g, '\n') === post.body ? parsed.body : post.body.replace(/\r?\n/g, parsed.eol);
  const closing = body && !parsed.closing.endsWith('\n') ? parsed.closing + parsed.eol : parsed.closing;
  const output = parsed.opening + editHeader(parsed, fields) + closing + body;
  if (source !== output) await replaceFile(path, output, source);
  return loadPost(root, post.id);
}


function safeRenamePart(name: string) {
  if (!name || name.length > 180 || /^[.]|[. ]$|[<>:"/\\|?*\u0000-\u001f]/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) {
    throw new Error('请输入有效的文件或文件夹名称。');
  }
}

export async function renamePost(root: string, id: string, requested: string, version: string) {
  const file = await postPath(root, id);
  const current = await loadPost(root, id);
  if (current.version !== version) throw new Error('文章已被外部修改，请重新加载再重命名。');
  const filename = posix.basename(id);
  const folder = posix.dirname(id);
  const bundle = filename.toLowerCase() === 'index.md' && id.split('/').length > 2;
  if (filename.toLowerCase() === '_index.md' || (filename.toLowerCase() === 'index.md' && !bundle)) {
    throw new Error('此文件是栏目入口，文件名由 Hugo 使用。');
  }
  const name = requested.trim();
  safeRenamePart(name);
  const newName = bundle || name.toLowerCase().endsWith('.md') ? name : name + '.md';
  if (!bundle && /^(?:index|_index)\.md$/i.test(newName)) throw new Error('请选择不同的文件名称，index.md 和 _index.md 由 Hugo 保留。');
  const newId = bundle ? posix.join(posix.dirname(folder), newName, filename) : posix.join(folder, newName);
  if (newId === id) return current;
  const target = await postPath(root, newId);
  const sourcePath = bundle ? dirname(file) : file;
  const targetPath = bundle ? dirname(target) : target;
  const caseOnly = process.platform === 'win32' && sourcePath.toLowerCase() === targetPath.toLowerCase();
  const present = await lstat(targetPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (present && !caseOnly) throw new Error('同名文件或文件夹已存在。');
  if (bundle || caseOnly) {
    await rename(sourcePath, targetPath);
  } else {
    try {
      await copyFile(file, target, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('同名文件或文件夹已存在。');
      throw error;
    }
    try {
      const info = await stat(file);
      await utimes(target, info.atime, info.mtime);
      if (digest(await readFile(file, 'utf8')) !== version || digest(await readFile(target, 'utf8')) !== version) {
        throw new Error('重命名期间文章被外部修改，请重新加载。');
      }
      await unlink(file);
    } catch (error) {
      await unlink(target).catch(() => {});
      throw error;
    }
  }
  return loadPost(root, newId);
}

export async function trashPost(root: string, id: string, version: string, recycle: (file: string) => Promise<void>) {
  if (!id.startsWith('posts/') || /(?:^|\/)_index\.md$/i.test(id)) throw new Error('只能删除文章或草稿。');
  const file = await postPath(root, id);
  if (digest(await readFile(file, 'utf8')) !== version) throw new Error('文章已被外部修改，请重新加载再删除。');
  await recycle(file);
}
