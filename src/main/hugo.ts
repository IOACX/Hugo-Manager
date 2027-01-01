import { createHash } from 'node:crypto';
import { chmod, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { command } from './command.ts';

export type HugoSource = 'custom' | 'managed' | 'bundled' | 'system' | 'missing';

export interface HugoVersionInfo {
  installed: boolean;
  currentVersion: string;
  rawVersion: string;
  source: HugoSource;
  path: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkError?: string;
}

export interface HugoInstallResult {
  version: string;
  path: string;
  rawVersion: string;
  upgraded: boolean;
}

export function managedHugoBinary(managedDir: string, platform = process.platform) {
  return join(managedDir, platform === 'win32' ? 'hugo.exe' : 'hugo');
}

export function parseHugoVersion(raw: string): string {
  const match = raw.match(/\bv?(\d+\.\d+\.\d+)\b/);
  return match ? match[1] : '';
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function isFile(filePath: string) {
  return stat(filePath).then(info => info.isFile(), () => false);
}

export async function resolveHugoLocation(
  preference: string,
  resources: string,
  platform = process.platform,
  env = process.env,
  managedDir = ''
): Promise<{ path: string; source: HugoSource }> {
  const explicit = preference.trim();
  if (explicit && !['hugo', 'hugo.exe'].includes(explicit.toLowerCase())) {
    return { path: explicit, source: 'custom' };
  }

  if (managedDir) {
    const managed = managedHugoBinary(managedDir, platform);
    if (await isFile(managed)) return { path: managed, source: 'managed' };
  }

  if (platform !== 'win32') {
    const bundled = join(resources, 'hugo', 'hugo');
    if (resources && await isFile(bundled)) return { path: bundled, source: 'bundled' };
    return { path: 'hugo', source: 'system' };
  }

  const bundled = join(resources, 'hugo', 'hugo.exe');
  if (resources && await isFile(bundled)) return { path: bundled, source: 'bundled' };

  const systemCandidates: string[] = [];
  if (env.LOCALAPPDATA) systemCandidates.push(win32.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'hugo.exe'));
  if (env.USERPROFILE) systemCandidates.push(win32.join(env.USERPROFILE, 'scoop', 'shims', 'hugo.exe'));
  if (env.ProgramData) systemCandidates.push(win32.join(env.ProgramData, 'chocolatey', 'bin', 'hugo.exe'));
  if (env.SystemDrive) systemCandidates.push(win32.join(env.SystemDrive + '\\', 'Hugo', 'bin', 'hugo.exe'));
  for (const file of systemCandidates) {
    if (await isFile(file)) return { path: file, source: 'system' };
  }
  return { path: 'hugo.exe', source: 'system' };
}

export async function findHugo(
  preference: string,
  resources: string,
  platform = process.platform,
  env = process.env,
  managedDir = ''
) {
  const resolved = await resolveHugoLocation(preference, resources, platform, env, managedDir);
  return resolved.path;
}

export function hugoAssetName(version: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch) {
  const clean = version.replace(/^v/i, '');
  if (platform === 'win32') {
    const cpu = arch === 'arm64' ? 'arm64' : 'amd64';
    return { archive: `hugo_extended_${clean}_windows-${cpu}.zip`, binary: 'hugo.exe', format: 'zip' as const };
  }
  if (platform === 'darwin') {
    return { archive: `hugo_extended_${clean}_darwin-universal.pkg`, binary: 'hugo', format: 'pkg' as const };
  }
  const cpu = arch === 'arm64' ? 'arm64' : 'amd64';
  return { archive: `hugo_extended_${clean}_linux-${cpu}.tar.gz`, binary: 'hugo', format: 'tar.gz' as const };
}

export async function fetchLatestHugoVersion(fetcher: typeof fetch = fetch): Promise<string> {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'HugoManager/0.0.1'
  };
  try {
    const response = await fetcher('https://api.github.com/repos/gohugoio/hugo/releases/latest', {
      headers,
      signal: AbortSignal.timeout(20_000)
    });
    if (response.ok) {
      const data = await response.json() as { tag_name?: unknown };
      const parsed = typeof data?.tag_name === 'string' ? parseHugoVersion(data.tag_name) : '';
      if (parsed) return parsed;
    }
  } catch { /* fall through to non-API redirect lookup */ }

  const redirectRes = await fetcher('https://github.com/gohugoio/hugo/releases/latest', {
    headers: { 'User-Agent': 'HugoManager/0.0.1' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000)
  }).catch(() => {
    throw new Error('无法连接 GitHub 获取最新 Hugo 版本，请检查网络连接。');
  });
  const fromUrl = parseHugoVersion(redirectRes.url || '');
  if (fromUrl) return fromUrl;
  const html = await redirectRes.text().catch(() => '');
  const tagMatch = html.match(/\/gohugoio\/hugo\/releases\/tag\/v(\d+\.\d+\.\d+)/);
  if (tagMatch) return tagMatch[1];
  throw new Error('无法解析最新 Hugo 版本号，请稍后重试。');
}

export function extractZipEntry(zipBytes: Uint8Array, targetName: string): Uint8Array {
  const buf = Buffer.from(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const want = targetName.toLowerCase();

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minPos = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let pos = buf.length - 22; pos >= minPos; pos--) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('下载的 Hugo 压缩包格式无效（找不到 ZIP 目录）。');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let offset = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('下载的 Hugo 压缩包目录已损坏。');
    }
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const entryName = buf.toString('utf8', offset + 46, offset + 46 + nameLen).replace(/\\/g, '/');
    const base = entryName.split('/').at(-1)?.toLowerCase() ?? '';

    if (base === want) {
      if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        throw new Error('ZIP 文件头已损坏。');
      }
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return new Uint8Array(compressed);
      if (method === 8) {
        const inflated = inflateRawSync(compressed);
        if (uncompressedSize && inflated.length !== uncompressedSize) {
          throw new Error('解压后的 Hugo 文件大小校验失败。');
        }
        return new Uint8Array(inflated);
      }
      throw new Error('不支持的 ZIP 压缩方式：' + method);
    }

    offset += 46 + nameLen + extraLen + commentLen;
  }

  throw new Error('在下载的 Hugo 压缩包中未找到 ' + targetName + '。');
}

function parseChecksumForAsset(checksumsText: string, archiveName: string): string {
  for (const rawLine of checksumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-f0-9]{64})\s+[*]?(.+)$/i);
    if (match && match[2].trim() === archiveName) return match[1].toLowerCase();
  }
  return '';
}

export async function downloadHugoVersion(
  managedDir: string,
  options?: {
    version?: string;
    platform?: NodeJS.Platform;
    arch?: string;
    fetcher?: typeof fetch;
    verifyBinary?: (binaryPath: string) => Promise<string>;
  }
): Promise<HugoInstallResult> {
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const fetcher = options?.fetcher ?? fetch;
  const version = (options?.version ? parseHugoVersion(options.version) : '') || await fetchLatestHugoVersion(fetcher);
  const { archive, binary, format } = hugoAssetName(version, platform, arch);
  const releaseBase = `https://github.com/gohugoio/hugo/releases/download/v${version}`;

  const [archiveRes, checksumRes] = await Promise.all([
    fetcher(`${releaseBase}/${archive}`, {
      headers: { 'User-Agent': 'HugoManager/0.0.1' },
      redirect: 'follow',
      signal: AbortSignal.timeout(180_000)
    }).catch(() => { throw new Error(`下载 Hugo v${version} 失败，请检查网络连接。`); }),
    fetcher(`${releaseBase}/hugo_${version}_checksums.txt`, {
      headers: { 'User-Agent': 'HugoManager/0.0.1' },
      redirect: 'follow',
      signal: AbortSignal.timeout(30_000)
    }).catch(() => null)
  ]);

  if (!archiveRes.ok) {
    throw new Error(`下载 Hugo v${version} 失败（HTTP ${archiveRes.status}）。`);
  }
  const archiveBytes = new Uint8Array(await archiveRes.arrayBuffer());
  if (archiveBytes.byteLength < 16) {
    throw new Error(`下载的 Hugo v${version} 文件为空或已损坏。`);
  }

  if (checksumRes?.ok) {
    const expected = parseChecksumForAsset(await checksumRes.text(), archive);
    if (expected) {
      const actual = createHash('sha256').update(archiveBytes).digest('hex');
      if (actual !== expected) {
        throw new Error(`Hugo v${version} 安装包 SHA-256 校验失败，已中止安装。`);
      }
    }
  }

  await mkdir(managedDir, { recursive: true });
  const finalPath = managedHugoBinary(managedDir, platform);
  const tempBinary = join(managedDir, `${binary}.download-${Date.now()}`);
  const tempArchive = join(managedDir, archive + `.tmp-${Date.now()}`);

  try {
    if (format === 'zip') {
      const extracted = extractZipEntry(archiveBytes, binary);
      await writeFile(tempBinary, extracted);
    } else {
      await writeFile(tempArchive, archiveBytes);
      const extractDir = join(managedDir, `.extract-${Date.now()}`);

      try {
        if (format === 'pkg') {
          await command('/usr/sbin/pkgutil', ['--expand-full', tempArchive, extractDir], managedDir);
          await rename(join(extractDir, 'Payload', binary), tempBinary);
        } else {
          await mkdir(extractDir, { recursive: true });
          await command('tar', ['-xzf', tempArchive, '-C', extractDir, binary], managedDir);
          await rename(join(extractDir, binary), tempBinary);
        }
      } finally {
        await rm(extractDir, { recursive: true, force: true }).catch(() => {});
        await rm(tempArchive, { force: true }).catch(() => {});
      }
    }

    if (platform !== 'win32') {
      await chmod(tempBinary, 0o755);
    }

    const verify = options?.verifyBinary ?? (async (bin: string) => {
      const out = (await command(bin, ['version'], managedDir)).trim();
      if (!parseHugoVersion(out)) {
        throw new Error('下载的 Hugo 程序无法正常执行，请重试。');
      }
      return out;
    });
    const rawVersion = await verify(tempBinary);
    const verifiedVersion = parseHugoVersion(rawVersion) || version;

    await rm(finalPath, { force: true }).catch(() => {});
    await rename(tempBinary, finalPath);
    return { version: verifiedVersion, path: finalPath, rawVersion, upgraded: true };
  } catch (error) {
    await rm(tempBinary, { force: true }).catch(() => {});
    await rm(tempArchive, { force: true }).catch(() => {});
    throw error;
  }
}

export async function probeHugoVersion(
  preference: string,
  resources: string,
  managedDir: string,
  cwd: string,
  options?: {
    checkLatest?: boolean;
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    fetcher?: typeof fetch;
    runVersion?: (bin: string) => Promise<string>;
  }
): Promise<HugoVersionInfo> {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const resolved = await resolveHugoLocation(preference, resources, platform, env, managedDir);
  const runVersion = options?.runVersion ?? (async (bin: string) => (await command(bin, ['version'], cwd)).trim());

  let installed = false;
  let rawVersion = '';
  let currentVersion = '';
  let source: HugoSource = resolved.source;

  try {
    rawVersion = await runVersion(resolved.path);
    currentVersion = parseHugoVersion(rawVersion);
    installed = Boolean(rawVersion);
  } catch {
    installed = false;
    source = 'missing';
  }

  let latestVersion = '';
  let checkError: string | undefined;
  if (options?.checkLatest) {
    try {
      latestVersion = await fetchLatestHugoVersion(options.fetcher);
    } catch (error) {
      checkError = error instanceof Error ? error.message : String(error);
    }
  }

  const updateAvailable = Boolean(latestVersion && (!installed || !currentVersion || compareVersions(latestVersion, currentVersion) > 0));
  return {
    installed,
    currentVersion,
    rawVersion,
    source,
    path: installed ? resolved.path : '',
    latestVersion,
    updateAvailable,
    ...(checkError ? { checkError } : {})
  };
}

const inflightDownloads = new Map<string, Promise<HugoInstallResult>>();

export async function ensureHugo(
  preference: string,
  resources: string,
  managedDir: string,
  cwd: string,
  options?: {
    platform?: NodeJS.Platform;
    arch?: string;
    env?: NodeJS.ProcessEnv;
    fetcher?: typeof fetch;
    runVersion?: (bin: string) => Promise<string>;
    verifyBinary?: (bin: string) => Promise<string>;
  }
): Promise<{ path: string; autoDownloaded: boolean; version?: string }> {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const resolved = await resolveHugoLocation(preference, resources, platform, env, managedDir);
  const runVersion = options?.runVersion ?? (async (bin: string) => (await command(bin, ['version'], cwd)).trim());

  try {
    const out = await runVersion(resolved.path);
    if (out) return { path: resolved.path, autoDownloaded: false, version: parseHugoVersion(out) };
  } catch {
    // Missing or unreadable Hugo binary
  }

  // If user explicitly configured a custom path, do not silently override it unless blank/default
  if (resolved.source === 'custom') {
    throw new Error(`找不到自定义的 Hugo 程序：${resolved.path}。请核对路径，或清空路径以自动下载最新 Hugo Extended。`);
  }

  if (!managedDir) {
    throw new Error('本机未检测到 Hugo Extended，且未配置托管下载目录。');
  }

  let task = inflightDownloads.get(managedDir);
  if (!task) {
    task = downloadHugoVersion(managedDir, {
      platform,
      arch: options?.arch,
      fetcher: options?.fetcher,
      verifyBinary: options?.verifyBinary
    }).finally(() => {
      inflightDownloads.delete(managedDir);
    });
    inflightDownloads.set(managedDir, task);
  }
  const installed = await task;
  return { path: installed.path, autoDownloaded: true, version: installed.version };
}
