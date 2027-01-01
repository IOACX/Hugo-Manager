import { mkdir, readdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { stringify } from 'smol-toml';
import { projectPath, toId, walk } from './files.ts';

export async function initializeSite(root: string) {
  if ((await readdir(root)).length) throw new Error('新建博客需要选择空文件夹。');
  await writeKanso(root, {
    'content/archives/_index.md': '---\ntitle: 归档\nlayout: archives\n---\n',
    'content/friends.md': '---\ntitle: 友情链接\nlayout: friends\n---\n',
    'content/about.md': '---\ntitle: 关于\nlayout: about\n---\n',
    'hugo.toml': stringify({
      baseURL: 'https://example.org/', locale: 'zh-CN', defaultContentLanguage: 'zh-cn',
      title: basename(root) || '我的博客', theme: 'kanso', buildDrafts: false
    })
  });
}

export async function installKanso(root: string) {
  const themes = await projectPath(root, 'themes');
  await mkdir(themes, { recursive: true });
  if ((await readdir(themes)).some(name => /^(?:hugo-theme-)?kanso$/i.test(name))) {
    throw new Error('已存在同名主题。');
  }
  await writeKanso(themes);
}

// Read individual files through Electron's ASAR-aware fs API. Only roll back files created here.
async function writeKanso(root: string, site?: Record<string, string>) {
  const source = join(import.meta.dirname, 'kanso');
  const paths = await walk(source);
  if (!paths.includes(join(source, 'layouts', 'index.html'))) throw new Error('缺少内置 Kanso 主题。');
  const directories = new Set<string>();
  const written: string[] = [];
  async function createDirectory(path: string) {
    if (path === root || directories.has(path)) return;
    await createDirectory(dirname(path));
    await mkdir(path);
    directories.add(path);
  }
  async function createFile(path: string, contents: string | Buffer) {
    await createDirectory(dirname(path));
    await writeFile(path, contents, { flag: 'wx' });
    written.push(path);
  }

  try {
    const target = site ? join(root, 'themes', 'kanso') : join(root, 'kanso');
    for (const file of paths) await createFile(join(target, toId(source, file)), await readFile(file));
    if (site) {
      for (const directory of ['static', 'data']) await createDirectory(join(root, directory));
      for (const [name, contents] of Object.entries(site)) await createFile(join(root, name), contents);
    }
  } catch (error) {
    for (const path of written.reverse()) await unlink(path).catch(() => {});
    for (const path of [...directories].reverse()) await rmdir(path).catch(() => {});
    throw error;
  }
}
