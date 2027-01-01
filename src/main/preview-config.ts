import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify as stringifyToml } from 'smol-toml';
import { command } from './command.ts';
import { isMap, isScalar, isSeq, parseDocument, type Document } from 'yaml';
import { projectPath, readOptional } from './files.ts';
import { themeName } from './themes.ts';

function ensureBothPostSections(params: Document) {
  const sections = params.get('mainSections', true);
  if (!isSeq(sections)) return false;
  const items = sections.items.map(item => isScalar(item) ? String(item.value ?? '') : '');
  let changed = false;
  if (items.includes('posts') && !items.includes('post')) {
    sections.add('post');
    changed = true;
  } else if (items.includes('post') && !items.includes('posts')) {
    sections.add('posts');
    changed = true;
  }
  return changed;
}

export async function stackPreviewConfig(root: string, selected: string, temp: string) {
  const theme = selected || themeName(await readOptional(await projectPath(root, 'hugo.toml')));
  if (!/^(?:hugo-theme-)?stack$/i.test(theme)) return;
  const source = await readOptional(await projectPath(root, 'config/_default/params.yml'));
  const params = parseDocument(source);
  if (params.errors.length) return;
  let changed = false;
  if (isSeq(params.get('widgets', true))) changed = params.delete('widgets');
  const date = params.get('dateFormat', true);
  if (isScalar(date) && typeof date.value === 'string') changed = params.delete('dateFormat') || changed;
  changed = ensureBothPostSections(params) || changed;
  if (!changed) return;

  // Leave the project files available for Reimu and let Stack load its own defaults.
  const config = join(temp, 'config');
  await cp(await projectPath(root, 'config'), config, { recursive: true, verbatimSymlinks: true });
  await writeFile(join(config, '_default', 'params.yml'), params.toString({ lineWidth: 0 }));
  return config;
}

export async function fixItPreviewConfig(root: string, selected: string, temp: string, hugo: string) {
  const theme = selected || themeName(await readOptional(await projectPath(root, 'hugo.toml')));
  if (!/^(?:hugo-theme-)?fixit$/i.test(theme)) return;
  const doc = parseDocument(await readOptional(await projectPath(root, 'config/_default/params.yml')));
  if (doc.errors.length) return;
  const configArgs = ['config', '--theme', theme, '--environment', 'development', '--format', 'json', '--logLevel', 'error'];
  const raw = await command(hugo, configArgs, root, {}, 15_000);
  const settings = JSON.parse(raw) as { params?: Record<string, unknown>; taxonomies?: Record<string, string> };
  const defaults = settings.params ?? {};
  let changed = ensureBothPostSections(doc);
  function convert(path: string[], value: unknown) {
    doc.setIn(path, value);
    changed = true;
  }
  const author = doc.get('author') ?? defaults.author;
  if (typeof author === 'string') convert(['author'], { name: author });
  const toc = doc.get('toc') ?? defaults.toc;
  if (typeof toc === 'boolean') convert(['toc'], { enable: toc });
  const powered = doc.getIn(['footer', 'powered']);
  if (typeof powered === 'boolean') convert(['footer', 'powered'], { enable: powered });
  const since = doc.getIn(['footer', 'since']);
  if (typeof since === 'number') convert(['footer', 'since'], String(since));
  if (isSeq(doc.getIn(['math', 'mathjax', 'options'], true))) {
    doc.deleteIn(['math', 'mathjax', 'options']);
    changed = true;
  }
  const taxonomies = settings.taxonomies ?? { category: 'categories', tag: 'tags' };
  const needsAuthorTaxonomy = defaults.author_archive !== false && !Object.values(taxonomies).includes('authors');
  if (!changed && !needsAuthorTaxonomy) return;
  const config = join(temp, 'config');
  const sourceDir = await projectPath(root, 'config');
  await cp(sourceDir, config, { recursive: true, verbatimSymlinks: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const directory = join(config, '_default');
  await mkdir(directory, { recursive: true });
  if (changed) await writeFile(join(directory, 'params.yml'), doc.toString({ lineWidth: 0 }));
  if (needsAuthorTaxonomy) {
    const taxonomyContent = stringifyToml({ ...taxonomies, author: 'authors' });
    await writeFile(join(directory, 'taxonomies.toml'), taxonomyContent);
    const environment = join(config, 'development');
    await mkdir(environment, { recursive: true });
    await writeFile(join(environment, 'taxonomies.toml'), taxonomyContent);
  }
  return config;
}

export async function themePreviewConfig(root: string, selected: string, temp: string, hugo: string): Promise<{
  config?: string;
  notices: string[];
}> {
  const notices: string[] = [];
  const theme = selected || themeName(await readOptional(await projectPath(root, 'hugo.toml')));
  if (!theme || /^(?:hugo-theme-)?reimu$/i.test(theme)) return { notices };

  const stack = await stackPreviewConfig(root, theme, temp);
  if (stack) {
    notices.push('Stack 预览已使用主题默认的小工具和日期格式');
    return { config: stack, notices };
  }
  const fixit = await fixItPreviewConfig(root, theme, temp, hugo);
  if (fixit) {
    notices.push('FixIt 预览已适配站点配置');
    return { config: fixit, notices };
  }

  const source = await readOptional(await projectPath(root, 'config/_default/params.yml'));
  if (!source.trim()) return { notices };
  const doc = parseDocument(source);
  if (doc.errors.length) return { notices };
  let changed = ensureBothPostSections(doc);

  const subtitle = doc.get('subtitle', true);
  if (isMap(subtitle)) {
    const text = subtitle.get('text');
    doc.set('subtitle', typeof text === 'string' ? text : '');
    changed = true;
  }

  if (/^(?:hugo-theme-)?(?:congo|blowfish)$/i.test(theme)) {
    const author = doc.get('author');
    if (typeof author === 'string') {
      doc.set('author', { name: author });
      changed = true;
    }
    if (doc.getIn(['homepage', 'showRecent']) === undefined) {
      doc.setIn(['homepage', 'showRecent'], true);
      changed = true;
    }
  }

  if (/^(?:hugo-)?book$/i.test(theme) && !doc.has('BookSection')) {
    doc.set('BookSection', 'posts');
    changed = true;
  }

  if (/^(?:hugo-theme-)?terminal$/i.test(theme) && !doc.has('contentTypeName')) {
    doc.set('contentTypeName', 'post');
    changed = true;
  }

  if (!changed) return { notices };
  const config = join(temp, 'config');
  await cp(await projectPath(root, 'config'), config, { recursive: true, verbatimSymlinks: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const directory = join(config, '_default');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'params.yml'), doc.toString({ lineWidth: 0 }));
  return { config, notices };
}
