import type { ImageItem, ImageSearch } from '../contracts.ts';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { projectPath, toId, walk } from './files.ts';

export const maxImageBytes = 32 * 1024 * 1024;
export const imagePattern = /\.(?:png|jpe?g|webp|avif|gif|ico)$/i;
export const staticUrl = (id: string) => '/' + id.slice('static/'.length).split('/').map(encodeURIComponent).join('/');

export function imageFormat(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > maxImageBytes) {
    throw new Error('请选择 32 MiB 以内的图片。');
  }
  const buffer = Buffer.from(bytes.subarray(0, 64));
  const hex = buffer.toString('hex');
  const ascii = buffer.toString('ascii');
  if (hex.startsWith('89504e470d0a1a0a')) return ['png', 'image/png'] as const;
  if (hex.startsWith('ffd8ff')) return ['jpg', 'image/jpeg'] as const;
  if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) return ['gif', 'image/gif'] as const;
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return ['webp', 'image/webp'] as const;
  if (['ftypavif', 'ftypavis'].includes(ascii.slice(4, 12))) return ['avif', 'image/avif'] as const;
  if (hex.startsWith('00000100')) return ['ico', 'image/x-icon'] as const;
  throw new Error('不支持此图片格式。可使用 PNG、JPEG、GIF、WebP、AVIF 或 ICO。');
}

const defaultSearch: ImageSearch = { search: '', from: '', to: '', sort: 'newest' };

function imageDay(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

function validateDates({ from, to }: ImageSearch) {
  for (const day of [from, to]) {
    if (!day) continue;
    const date = new Date(day + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new Error('请输入有效的图片日期。');
    }
  }
  if (from && to && from > to) throw new Error('开始日期不能晚于结束日期。');
}

function filterDates(images: ImageItem[], { from, to, sort }: ImageSearch) {
  return images.map(item => ({ item, day: imageDay(item.date), timestamp: Date.parse(item.date) }))
    .filter(({ day }) => (!from && !to) || Boolean(day && (!from || day >= from) && (!to || day <= to)))
    .sort((a, b) => {
      if (!a.day || !b.day) return Number(Boolean(b.day)) - Number(Boolean(a.day)) || a.item.id.localeCompare(b.item.id);
      return (sort === 'oldest' ? a.timestamp - b.timestamp : b.timestamp - a.timestamp) || a.item.id.localeCompare(b.item.id);
    }).map(({ item }) => item);
}

export async function localImages(root: string, filters: ImageSearch = defaultSearch): Promise<ImageItem[]> {
  validateDates(filters);
  const directory = await projectPath(root, 'static');
  const search = filters.search.trim().toLocaleLowerCase();
  const paths = (await walk(directory)).filter(path => imagePattern.test(path) && toId(directory, path).toLocaleLowerCase().includes(search));
  const images = await Promise.all(paths.map(async path => {
    const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info?.isFile()) return null;
    const id = toId(root, path);
    return { id, name: basename(path), url: staticUrl(id), date: info.mtime.toISOString() };
  }));
  return filterDates(images.filter(image => image !== null), filters);
}

export async function saveLocalImage(root: string, bytes: Uint8Array): Promise<ImageItem> {
  const [extension] = imageFormat(bytes);
  const name = randomUUID() + '.' + extension;
  const id = 'static/images/' + name;
  const path = await projectPath(root, id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes, { flag: 'wx' });
  return { id, name, url: staticUrl(id), date: (await stat(path)).mtime.toISOString() };
}

export function hasReference(source: string, url: string): boolean {
  const variants = new Set([url, url.replaceAll('&', '&amp;')]);
  try { variants.add(decodeURI(url)); } catch { /* retain original */ }
  if (url.startsWith('/')) for (const value of [...variants]) variants.add(value.slice(1));
  return [...variants].some(value => value.length > 0 && source.includes(value));
}

export async function findReferences(root: string, url: string): Promise<string[]> {
  const paths = await Promise.all(['content', 'config', 'data', 'layouts', 'themes', 'assets'].map(dir => projectPath(root, dir).then(walk)));
  const files = [join(root, 'hugo.toml'), ...paths.flat()].filter(path => /\.(md|html|ya?ml|toml|json|css)$/i.test(path));
  const matches: string[] = [];
  for (const path of files) {
    const source = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (hasReference(source, url)) matches.push(toId(root, path));
  }
  return matches;
}
