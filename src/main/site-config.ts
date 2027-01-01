import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { isMap, parseDocument } from 'yaml';
import type { BlogConfig, BlogConfigEdit, BlogFields } from '../contracts.ts';
import { digest, projectPath, readBytes, readOptional, replaceFile } from './files.ts';
import { changeConfig } from './themes.ts';

const keyOf = (value: object, key: string) =>
  Object.keys(value).find(candidate => candidate.toLowerCase() === key.toLowerCase()) ?? key;

function readToml(source: string) {
  try { return parseToml(source); }
  catch (error) { throw new Error('hugo.toml 的 TOML 格式有误。\n' + (error as Error).message); }
}

function readParams(source: string) {
  const doc = parseDocument(source);
  if (doc.errors.length) throw new Error('主题参数的 YAML 格式有误。\n' + doc.errors[0].message);
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error('主题参数需要使用 YAML 键值表。');
  return doc;
}

function siteValues(toml: string, params: string) {
  const config = readToml(toml);
  const yaml = readParams(params);
  const paramsKey = keyOf(config, 'params');
  const entry = config[paramsKey];
  const options = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? entry : {};
  const yamlKeys = isMap(yaml.contents) ? yaml.contents.items.map(pair => String(pair.key)) : [];
  const param = (name: string) => {
    const yamlKey = yamlKeys.find(key => key.toLowerCase() === name);
    const tomlKey = keyOf(options, name);
    const value = yamlKey === undefined ? Reflect.get(options, tomlKey) : yaml.get(yamlKey);
    return { yamlKey, tomlKey, text: value == null ? '' : typeof value === 'string' ? value : null };
  };
  const text = (name: string) => {
    const value = config[keyOf(config, name)];
    return typeof value === 'string' ? value : '';
  };
  const themes = config[keyOf(config, 'theme')];
  const reimu = [themes].flat().some(theme => typeof theme === 'string' && /^(?:hugo-theme-)?reimu$/i.test(theme));
  const fields: BlogFields = {
    baseURL: text('baseURL'), title: text('title'), copyright: text('copyright'),
    author: param('author').text, description: param('description').text,
    reimuCopyright: reimu ? param('copyright').text : null
  };
  return { config, yaml, fields, param, paramsKey, options };
}

async function configSources(root: string) {
  const [file, paramsFile] = await Promise.all([projectPath(root, 'hugo.toml'), projectPath(root, 'config/_default/params.yml')]);
  const [toml, params] = await Promise.all([readFile(file, 'utf8'), readOptional(paramsFile)]);
  const iconFile = await projectPath(root, 'static/favicon.ico');
  const icon = await readBytes(iconFile);
  return { file, paramsFile, toml, params, icon, iconFile, version: digest(JSON.stringify([root, toml, params, digest(icon)])) };
}

export async function readSiteConfig(root: string): Promise<BlogConfig> {
  const { version, toml, params, icon: bytes } = await configSources(root);
  const icon = bytes.length ? 'data:image/x-icon;base64,' + bytes.toString('base64') : undefined;
  try { return { version, toml, params, icon, fields: siteValues(toml, params).fields, issue: '' }; }
  catch (error) { return { version, toml, params, fields: null, issue: (error as Error).message }; }
}

function normalizeBaseURL(value: string) {
  const input = value.trim();
  try {
    if (!input || /[\s\\?#]/.test(input)) throw new Error();
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : 'https://' + input);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.href;
  } catch {
    throw new Error('请输入有效的博客网址，例如 https://example.com/。');
  }
}

function matchLineEndings(next: string, original: string) {
  return original.includes('\r\n') ? next.replace(/\r?\n/g, '\r\n') : next;
}

function updateTomlParam(source: string, paramsKey: string, key: string, value: string) {
  const start = /^[ \t]*\[params\][ \t]*(?:#[^\r\n]*)?\r?\n/mi.exec(source);
  if (start) {
    const index = start.index + start[0].length;
    const end = source.slice(index).search(/^[ \t]*\[/m);
    const tail = end === -1 ? source.length : index + end;
    const section = source.slice(index, tail);
    const patched = source.slice(0, index) + changeConfig(section, { [key]: value }) + source.slice(tail);
    const expected = readToml(source);
    Reflect.set(expected[paramsKey] as object, key, value);
    if (isDeepStrictEqual(readToml(patched), expected)) return patched;
  }
  throw new Error('请在 hugo.toml 编辑器中修改此主题参数。');
}

function applyCommon(toml: string, params: string, values: BlogFields) {
  const current = siteValues(toml, params);
  const updates: Record<string, string> = {};
  for (const name of ['baseURL', 'title', 'copyright'] as const) {
    const input = values[name];
    if (typeof input !== 'string') throw new Error('无效的站点设置。');
    if (input !== current.fields[name]) {
      updates[keyOf(current.config, name)] = name === 'baseURL' ? normalizeBaseURL(input) : input;
    }
  }
  let nextToml = Object.keys(updates).length ? changeConfig(toml, updates) : toml;
  const expected = Object.assign(readToml(toml), updates);
  if (!isDeepStrictEqual(readToml(nextToml), expected)) {
    throw new Error('请在 hugo.toml 编辑器中修改此项设置。');
  }
  let yamlChanged = false;
  for (const [field, name] of [['author', 'author'], ['description', 'description'], ['reimuCopyright', 'copyright']] as const) {
    const value = values[field];
    if (current.fields[field] === null || current.fields[field] === value) continue;
    if (typeof value !== 'string') throw new Error('无效的主题参数。');
    const { yamlKey, tomlKey } = current.param(name);
    if (yamlKey === undefined && Object.hasOwn(current.options, tomlKey)) {
      nextToml = updateTomlParam(nextToml, current.paramsKey, tomlKey, value);
    } else {
      current.yaml.set(yamlKey ?? name, value);
      yamlChanged = true;
    }
  }
  return { toml: nextToml, params: yamlChanged ? matchLineEndings(current.yaml.toString({ lineWidth: 0 }), params) : params };
}

// One 128 px PNG frame in an ICO directory, supported by Windows and modern browsers.
function favicon(bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.length > 256 * 1024) throw new Error('无效的图标。');
  const png = Buffer.from(bytes);
  if (png.length < 45 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== 128 || png.readUInt32BE(20) !== 128 ||
      png.toString('ascii', png.length - 8, png.length - 4) !== 'IEND') throw new Error('无效的图标图片。');
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = header[7] = 128;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

export async function saveSiteConfig(root: string, edit: BlogConfigEdit) {
  const original = await configSources(root);
  if (edit.version !== original.version) throw new Error('站点设置已被外部修改，请重新加载后再保存。');
  let next = { toml: original.toml, params: original.params };
  if (edit.mode === 'common') {
    next = applyCommon(next.toml, next.params, edit.values);
  } else if ((edit.mode === 'toml' || edit.mode === 'params') && typeof edit.source === 'string') {
    next[edit.mode] = matchLineEndings(edit.source, next[edit.mode]);
    if (edit.mode === 'toml') readToml(next.toml);
    else readParams(next.params);
  } else {
    throw new Error('无效的站点设置。');
  }

  const icon = edit.mode === 'common' && edit.iconPng ? favicon(edit.iconPng) : undefined;
  if (next.toml !== original.toml) await replaceFile(original.file, next.toml, original.toml);
  try {
    if (next.params !== original.params) await replaceFile(original.paramsFile, next.params, original.params);
    if (icon) {
      try { await replaceFile(original.iconFile, icon, original.icon); }
      catch (error) {
        if (next.params !== original.params) await replaceFile(original.paramsFile, original.params, next.params);
        throw error;
      }
    }
  } catch (error) {
    if (next.toml !== original.toml) await replaceFile(original.file, original.toml, next.toml);
    throw error;
  }
  return readSiteConfig(root);
}
