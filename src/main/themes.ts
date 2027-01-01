import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseToml } from 'smol-toml';
import { parseDocument } from 'yaml';
import type { SiteSettings } from '../contracts.ts';
import { command } from './command.ts';
import { projectPath, readOptional, replaceFile } from './files.ts';
import { themePreviewConfig } from './preview-config.ts';

export const themeName = (source: string) => String(parseToml(source).theme ?? '');

export function changeConfig(source: string, updates: Record<string, string | boolean>) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const table = /^[ \t]*\[/m.exec(source);
  let head = table ? source.slice(0, table.index) : source;
  for (const [key, value] of Object.entries(updates)) {
    const literal = JSON.stringify(value);
    const assignment = new RegExp('^([ \\t]*' + key + '[ \\t]*=[ \\t]*)("(?:\\\\.|[^"\\\\])*"|\\x27[^\\x27]*\\x27|true|false)([ \\t]*(?:#[^\\r\\n]*)?)(?=\\r?$)', 'm');
    if (key === 'theme' && Array.isArray(parseToml(source).theme)) {
      const single = /^([ \t]*theme[ \t]*=[ \t]*)\[[ \t]*["'][\w.-]+["'][ \t]*,?[ \t]*\]([ \t]*(?:#[^\r\n]*)?)(?=\r?$)/m;
      if (!single.test(head)) throw new Error('请在 hugo.toml 中确认多主题列表，仅保留要使用的主题。');
      head = head.replace(single, (_line, prefix: string, suffix: string) => prefix + '[' + literal + ']' + suffix);
    } else if (assignment.test(head)) {
      head = head.replace(assignment, (_line, prefix: string, _old, suffix: string) => prefix + literal + suffix);
    } else {
      if (Object.hasOwn(parseToml(source), key)) throw new Error('请先将 ' + key + ' 调整为单行设置。');
      head += (head && !head.endsWith('\n') ? eol : '') + key + ' = ' + literal + eol;
    }
  }
  const output = head + (table ? source.slice(table.index) : '');
  parseToml(output);
  return output;
}

const configPath = (root: string) => projectPath(root, 'hugo.toml');
const paramsPath = (root: string) => projectPath(root, 'config/_default/params.yml');

export async function ensureDraftsExcluded(root: string) {
  const file = await configPath(root);
  const source = await readFile(file, 'utf8');
  if (parseToml(source).buildDrafts !== false) {
    await replaceFile(file, changeConfig(source, { buildDrafts: false }), source);
  }
}

async function params(root: string) {
  const path = await paramsPath(root);
  const source = await readOptional(path);
  const doc = parseDocument(source);
  if (doc.errors.length) throw new Error('主题参数文件不是有效的 YAML。');
  return { doc, path, source };
}

const themeNames = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === 'string' && Boolean(item));

const isKanso = (name: string) => /^(?:hugo-theme-)?kanso$/i.test(name);

const sameTheme = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

export async function effectiveThemeNames(root: string, hugo: string) {
  const configs = await Promise.all(['production', 'development'].map(async environment => {
    const raw = await command(hugo, ['config', '--environment', environment, '--format', 'json', '--logLevel', 'error', '--noBuildLock'], root, {}, 15_000);
    const config = JSON.parse(raw) as { theme?: unknown; module?: { imports?: { path?: string; disable?: boolean }[] } };
    const imports = config.module?.imports?.filter(item => !item.disable).map(item => item.path);
    return [...themeNames(config.theme), ...themeNames(imports)];
  }));
  return [...new Set(configs.flat())];
}

export async function themeInfo(root: string, effective: string[] = []) {
  const config = parseToml(await readFile(await configPath(root), 'utf8'));
  const configured = themeNames(config.theme);
  const active = configured[0] ?? '';
  const directory = await projectPath(root, 'themes');
  const names = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const { doc } = await params(root);
  const text = (key: string) => String(doc.get(key) ?? '');
  const paperMode = doc.get('defaultTheme');
  const kansoMode = doc.get('kansoAppearance') ?? (config.params as Record<string, unknown> | undefined)?.kansoAppearance;
  const settings: SiteSettings = {
    title: String(config.title ?? ''), description: text('description'), author: text('author'),
    banner: text('banner'), avatar: text('avatar'),
    darkMode: isKanso(active) ? (kansoMode === 'dark' ? 'true' : kansoMode === 'light' ? 'false' : 'auto')
      : active === 'PaperMod'
      ? (paperMode === 'dark' ? 'true' : paperMode === 'light' ? 'false' : 'auto')
      : String(doc.getIn(['dark_mode', 'enable']) ?? 'auto')
  };
  const installed = names.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name);
  const activeNames = installed.filter(name => [...configured, ...effective].some(theme => sameTheme(name, theme)));
  return { active, activeNames, names: installed, settings };
}

export async function saveThemeSettings(root: string, values: SiteSettings) {
  if (!['auto', 'true', 'false'].includes(values.darkMode)) throw new Error('无效的外观设置。');
  const config = await configPath(root);
  const source = await readFile(config, 'utf8');
  const current = await themeInfo(root);
  const { doc, path, source: oldParams } = await params(root);
  let editedParams = false;
  const keys = current.active === 'reimu' ? ['description', 'author', 'banner', 'avatar'] as const : ['description', 'author'] as const;
  for (const key of keys) {
    if (current.settings[key] === values[key]) continue;
    doc.set(key, values[key]);
    editedParams = true;
  }
  if (current.settings.darkMode !== values.darkMode) {
    if (isKanso(current.active)) {
      doc.set('kansoAppearance', values.darkMode === 'true' ? 'dark' : values.darkMode === 'false' ? 'light' : 'auto');
      editedParams = true;
    }
    if (current.active === 'PaperMod') {
      doc.set('defaultTheme', values.darkMode === 'true' ? 'dark' : values.darkMode === 'false' ? 'light' : 'auto');
      editedParams = true;
    }
    if (current.active === 'reimu') {
      doc.setIn(['dark_mode', 'enable'], values.darkMode === 'auto' ? 'auto' : values.darkMode === 'true');
      editedParams = true;
    }
  }
  if (editedParams) {
    const yaml = doc.toString({ lineWidth: 0 });
    await replaceFile(path, oldParams.includes('\r\n') ? yaml.replace(/\n/g, '\r\n') : yaml, oldParams);
  }
  if (current.settings.title !== values.title) {
    await replaceFile(config, changeConfig(source, { title: values.title }), source);
  }
}

export async function validateThemeName(root: string, name: string) {
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(name)) throw new Error('主题名无效。');
  const directory = await projectPath(root, 'themes/' + name);
  if (!await stat(directory).then(info => info.isDirectory(), () => false)) throw new Error('主题目录不存在。');
  return directory;
}

export async function recycleTheme(root: string, name: string, effective: string[], recycle: (directory: string) => Promise<void>) {
  const directory = await validateThemeName(root, name);
  const configured = themeNames(parseToml(await readFile(await configPath(root), 'utf8')).theme);
  if ([...configured, ...effective].some(theme => sameTheme(name, theme))) {
    throw new Error('此主题正在使用，请先启用其他主题。');
  }
  await recycle(directory);
}

export async function activateTheme(root: string, hugo: string, name: string) {
  await validateThemeName(root, name);
  const config = await configPath(root);
  const source = await readFile(config, 'utf8');
  const temp = await mkdtemp(join(tmpdir(), 'hugo-theme-'));
  try {
    const { config: configDir, notices } = await themePreviewConfig(root, name, temp, hugo);
    await command(hugo, ['--theme', name, '--destination', join(temp, 'public'), '--cacheDir', join(temp, 'cache'),
      '--noBuildLock', '--buildDrafts=false', ...(configDir ? ['--configDir', configDir] : [])],
      root, { HUGO_RESOURCEDIR: join(temp, 'resources') });
    await replaceFile(config, changeConfig(source, { theme: name }), source);
    return notices.join('，');
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export async function installTheme(root: string, git: string, source: string, remote: boolean) {
  const base = await projectPath(root, 'themes');
  await mkdir(base, { recursive: true });
  let name: string;
  if (remote) {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('请使用 HTTPS Git 仓库地址。');
    }
    name = basename(url.pathname).replace(/\.git$/i, '');
  } else {
    name = basename(resolve(source));
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(name)) throw new Error('主题目录名无效。');
  const destination = await projectPath(root, 'themes/' + name);
  if (await stat(destination).then(() => true, () => false)) throw new Error('已存在同名主题。');
  const temp = await mkdtemp(join(base, '.install-'));
  try {
    const copied = join(temp, 'theme');
    if (remote) {
      await command(git, ['-c', 'protocol.file.allow=never', 'clone', '--depth', '1', '--', source, copied], root);
    } else {
      if (resolve(temp).startsWith(resolve(source) + sep)) throw new Error('请直接选择主题目录。');
      await cp(source, copied, { recursive: true, filter: file => basename(file) !== '.git' });
    }
    await rm(join(copied, '.git'), { recursive: true, force: true });
    const entries = await readdir(copied, { withFileTypes: true, recursive: true });
    if (entries.some(entry => entry.isSymbolicLink())) throw new Error('主题包含符号链接。');
    if (!await stat(join(copied, 'layouts')).then(info => info.isDirectory(), () => false)) throw new Error('找不到 Hugo 主题模板。');
    if (await stat(destination).then(() => true, () => false)) throw new Error('已存在同名主题。');
    await rename(copied, destination);
  } finally { await rm(temp, { recursive: true, force: true }); }
}
