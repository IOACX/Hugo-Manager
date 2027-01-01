import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { digest, projectPath, readOptional, replaceFile } from './files.ts';
import { themeName, validateThemeName } from './themes.ts';

const shortcode = `<ul>
  {{- range hugo.Data.friends }}
  <li><a href="{{ .url }}">{{ .name }}</a>{{ with .desc }} — {{ . }}{{ end }}</li>
  {{- end }}
</ul>
`;

// The unmodified PaperMod templates from the blog's existing checkout.
// Fingerprint all four before changing any, since custom templates can use a different context.
const paperModCoverTemplates = {
  'cover.html': '277520781857e56fe4713a699ffbde169a45fb61f44d23739d6deca571dae8c3',
  'templates/opengraph.html': 'f53ac497db3053295e92536dbc9951f20adbd2a6bd2f920c4eeaf7c6d7c9cfda',
  'templates/schema_json.html': '756d98ff62ab5147059c51b6ac3bd8ed461c7de783e6cc9955a25e9fcc03f2fb',
  'templates/twitter_cards.html': '329cc121fc4f838d5f36d3efd797200e94231b612278f5d97c346a8546a87811'
};

function coverMap(name: string, source: string) {
  return `{{- ${name} := dict -}}
{{- if reflect.IsMap ${source} -}}
  {{- ${name} = ${source} -}}
{{- else if eq (printf "%T" ${source}) "string" -}}
  {{- ${name} = dict "image" ${source} -}}
{{- end -}}
`;
}

async function repairPaperModCovers(root: string, prefix: string) {
  const changes = [];
  for (const [name, hash] of Object.entries(paperModCoverTemplates)) {
    const path = await projectPath(root, prefix + 'layouts/_partials/' + name);
    const original = await readOptional(path);
    const normalized = original.replace(/\r\n/g, '\n');
    if (digest(normalized) !== hash) return false;
    let patched = normalized.replace(/(site|\$)?\.Params\.cover(?=\.)/g, (_match, context) =>
      context === 'site' ? '$managerSiteCover' : '$managerPageCover');
    const pageCover = coverMap('$managerPageCover', '.Params.cover');
    if (name === 'cover.html') {
      const firstLine = patched.indexOf('\n') + 1;
      patched = patched.slice(0, firstLine) + pageCover + coverMap('$managerSiteCover', 'site.Params.cover') + patched.slice(firstLine);
    } else {
      patched = pageCover + patched;
    }
    changes.push({ path, original, patched: original.includes('\r\n') ? patched.replace(/\n/g, '\r\n') : patched });
  }

  const completed = [];
  try {
    for (const change of changes) {
      await replaceFile(change.path, change.patched, change.original);
      completed.push(change);
    }
  } catch (error) {
    for (const change of completed.reverse()) await replaceFile(change.path, change.original, change.patched);
    throw error;
  }
  return true;
}

async function repairFriends(root: string, prefix: string) {
  for (const parent of new Set(['layouts/', prefix + 'layouts/'])) {
    for (const directory of ['shortcodes', '_shortcodes']) {
      const candidate = await projectPath(root, parent + directory + '/friendsLink.html');
      const existing = await stat(candidate).catch((failure: NodeJS.ErrnoException) => {
        if (failure.code !== 'ENOENT') throw failure;
      });
      if (existing) return false;
    }
  }
  const file = await projectPath(root, prefix + 'layouts/_shortcodes/friendsLink.html');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, shortcode, { flag: 'wx' });
  return true;
}

async function repairCoderPostLi(root: string, prefix: string) {
  if (!prefix) return false;
  const source = await projectPath(root, prefix + 'layouts/posts/li.html');
  const content = await readOptional(source);
  if (!content) return false;
  const target = await projectPath(root, prefix + 'layouts/post/li.html');
  const existing = await stat(target).catch((failure: NodeJS.ErrnoException) => {
    if (failure.code !== 'ENOENT') throw failure;
  });
  if (existing) return false;
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, { flag: 'wx' });
  return true;
}

function unquoteTomlKey(segment: string) {
  if (segment.startsWith('"') && segment.endsWith('"')) return segment.slice(1, -1);
  if (segment.startsWith("'") && segment.endsWith("'")) return segment.slice(1, -1);
  return segment;
}

function getTomlTable(parsed: Record<string, unknown>, path: string[]): Record<string, unknown> | undefined {
  let current: unknown = parsed;
  for (const segment of path) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    const key = Object.keys(current).find(candidate => candidate.toLowerCase() === segment.toLowerCase());
    if (!key) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current && typeof current === 'object' && !Array.isArray(current)
    ? current as Record<string, unknown>
    : undefined;
}

function hasKeyCaseInsensitive(table: Record<string, unknown> | undefined, target: string) {
  if (!table) return false;
  return Object.keys(table).some(key => key.toLowerCase() === target.toLowerCase());
}

export function migrateDeprecatedLanguageCode(source: string): string | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = parseToml(source) as Record<string, unknown>;
  } catch {
    return null;
  }

  const lines = source.split(/(\r?\n)/);
  let changed = false;
  let tablePath: string[] = [];
  let inMultiline: '"""' | "'''" | '' = '';
  const output: string[] = [];

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const eol = lines[i + 1] ?? '';

    if (inMultiline) {
      output.push(line, eol);
      if (line.includes(inMultiline)) inMultiline = '';
      continue;
    }

    const headerMatch = /^[ \t]*(\[\[?)[ \t]*([^\r\n\]]+?)[ \t]*(\]\]?)[ \t]*(?:#[^\r\n]*)?$/.exec(line);
    if (headerMatch) {
      if (headerMatch[1] === '[[' || headerMatch[3] === ']]') {
        tablePath = ['__array__'];
      } else {
        tablePath = headerMatch[2].match(/"(?:\\.|[^"\\])*"|'[^']*'|[^.\s]+/g)?.map(unquoteTomlKey) ?? [];
      }
      output.push(line, eol);
      continue;
    }

    const isEligibleTable = tablePath.length === 0 || (
      tablePath.length === 2 &&
      tablePath[0].toLowerCase() === 'languages'
    );

    if (isEligibleTable) {
      const assignMatch = /^([ \t]*)languageCode([ \t]*=[ \t]*(?:"(?:\\.|[^"\\])*"|'[^']*')[ \t]*(?:#[^\r\n]*)?)$/i.exec(line);
      if (assignMatch) {
        const table = getTomlTable(parsed, tablePath);
        if (hasKeyCaseInsensitive(table, 'locale')) {
          changed = true;
          continue;
        }
        output.push(assignMatch[1] + 'locale' + assignMatch[2], eol);
        changed = true;
        continue;
      }
    }

    const tripleDouble = (line.match(/"""/g) ?? []).length;
    const tripleSingle = (line.match(/'''/g) ?? []).length;
    if (tripleDouble % 2 === 1) inMultiline = '"""';
    else if (tripleSingle % 2 === 1) inMultiline = "'''";
    output.push(line, eol);
  }

  if (!changed) return null;
  const result = output.join('');
  try {
    parseToml(result);
  } catch {
    return null;
  }
  return result;
}

const deprecatedConfigFiles = [
  'hugo.toml',
  'config.toml',
  'config/_default/hugo.toml',
  'config/_default/config.toml',
  'config/_default/languages.toml'
];

async function repairLanguageCode(root: string) {
  let repaired = false;
  for (const relativePath of deprecatedConfigFiles) {
    let file: string;
    try {
      file = await projectPath(root, relativePath);
    } catch {
      continue;
    }
    const original = await readOptional(file);
    if (!original) continue;
    const updated = migrateDeprecatedLanguageCode(original);
    if (!updated || updated === original) continue;
    await replaceFile(file, updated, original);
    repaired = true;
  }
  return repaired;
}

export async function withThemeCompatibility<T>(root: string, selectedTheme: string, build: () => Promise<T>) {
  const repairs: string[] = [];
  while (true) {
    try {
      return { value: await build(), repair: repairs.join('，') };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const deprecatedLanguageCode = /config key languageCode was deprecated|languageCode.*Use locale instead/i.test(error.message);
      const missingFriends = /template for shortcode "friendsLink" not found/.test(error.message);
      const legacyCover = /\.Params\.cover\./.test(error.message) && /can't evaluate field \w+ in type string/.test(error.message);
      const missingLi = /error calling Render: template "li" not found/.test(error.message);
      const languageNotice = '已将配置中已移除的 languageCode 自动迁移为 locale';
      if (deprecatedLanguageCode && !repairs.includes(languageNotice) && await repairLanguageCode(root)) {
        repairs.push(languageNotice);
        continue;
      }
      if (missingFriends || legacyCover || missingLi) {
        const name = selectedTheme || themeName(await readOptional(await projectPath(root, 'hugo.toml')));
        // Scope changes to this theme so switching themes preserves their own layouts.
        if (name) await validateThemeName(root, name);
        const prefix = name ? 'themes/' + name + '/' : '';
        const friends = '已补齐友情链接模板（friendsLink）';
        const covers = '已适配 PaperMod 的旧文章封面';
        const coderLi = '已补齐 Coder 主题的文章列表项模板';
        if (missingFriends && !repairs.includes(friends) && await repairFriends(root, prefix)) {
          repairs.push(friends);
          continue;
        }
        if (legacyCover && /^(?:hugo-)?papermod$/i.test(name) && !repairs.includes(covers) && await repairPaperModCovers(root, prefix)) {
          repairs.push(covers);
          continue;
        }
        if (missingLi && !repairs.includes(coderLi) && await repairCoderPostLi(root, prefix)) {
          repairs.push(coderLi);
          continue;
        }
      }
      if (repairs.length) throw new Error(repairs.join('，') + '，Hugo 仍报告以下错误。\n' + error.message);
      throw error;
    }
  }
}
