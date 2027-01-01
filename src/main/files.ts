import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

export async function projectPath(root: string, id: string): Promise<string> {
  if (id.split('/').some(segment => !segment || segment === '.' || segment === '..' || segment === '.git')) {
    throw new Error('文件路径不在博客项目内。');
  }
  const path = resolve(root, id);
  const rel = relative(root, path);
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || id.includes('\\') || id.includes(':')) {
    throw new Error('文件路径不在博客项目内。');
  }

  let current = root;
  for (const segment of rel.split(sep)) {
    current = join(current, segment);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info?.isSymbolicLink()) throw new Error('应用无法操作符号链接：' + id);
  }
  return path;
}

export async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === '.git') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    if (entry.isFile()) files.push(path);
  }
  return files;
}

export const toId = (root: string, path: string) => relative(root, path).split(sep).join('/');

export async function readOptional(path: string): Promise<string> {
  return readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
}

export function readBytes(path: string) {
  return readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return Buffer.alloc(0);
    throw error;
  });
}

export async function replaceFile(path: string, data: string | Uint8Array, expected?: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = join(dirname(path), '.hugo-manager-' + randomUUID() + '.tmp');
  try {
    await writeFile(temp, data, { flag: 'wx' });
    if (expected !== undefined && (typeof expected === 'string'
      ? await readOptional(path) !== expected
      : !(await readBytes(path)).equals(expected))) {
      throw new Error('文件已被外部修改，请重新加载后再保存。');
    }
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
