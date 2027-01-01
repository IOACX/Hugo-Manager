import { packager } from '@electron/packager';
import extract from 'extract-zip';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [platform = process.platform, ...targets] = process.argv.slice(2);
const win = platform === 'win32';
const out = resolve('out');
const cache = resolve(process.env.HUGO_MANAGER_CACHE || 'out/cache');
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const electronVersion = pkg.devDependencies.electron;
const checksums = JSON.parse(await readFile('node_modules/electron/checksums.json', 'utf8'));
await mkdir(out, { recursive: true });
await mkdir(cache, { recursive: true });

async function download(repo, version, name, hash) {
  const path = join(cache, name);
  let bytes;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const res = await fetch('https://github.com/' + repo + '/releases/download/' + version + '/' + name);
    if (!res.ok) throw new Error(name + ' HTTP ' + res.status);
    bytes = Buffer.from(await res.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('Invalid checksum for ' + name);
  await writeFile(path, bytes, { flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });
  return path;
}

async function make(stage, arch) {
  const electron = `electron-v${electronVersion}-${platform}-${arch}.zip`;
  await download('electron/electron', 'v' + electronVersion, electron, checksums[electron]);
  const hugo = await download('gohugoio/hugo', 'v0.169.0',
    'hugo_extended_0.169.0_' + (win ? 'windows-amd64.zip' : 'darwin-universal.pkg'),
    win ? '396b4c8326dc2dd61c2618f825042781c5ea43e1ac1375a2204a9fde4e98b84c'
      : 'd48dfd5adab308f941e83e48c5ba925747cf383395972278942cf526ad27cf38');
  const sass = await download('sass/dart-sass', '1.105.1',
    'dart-sass-1.105.1-' + (win ? 'windows-x64.zip' : 'macos-' + arch + '.tar.gz'),
    win ? '3f76ae65dd7b494cc25cd2257f3be608e074b2d33b7328d9ba565bd60ba54f7e'
      : arch === 'arm64' ? '4453e66a326f350821622912d99115eefe6a636838a10a279e341254ef00594d'
        : 'f40e107223cebaaf3dbd6c6ed5849dbb791efd008f80a58df2746e5fa54cf1eb');
  const dir = join(stage, 'app');
  const hugoDir = join(stage, 'hugo');
  await mkdir(hugoDir);
  await cp('dist', join(dir, 'dist'), { recursive: true });
  const { name, productName, author, description, main, version } = pkg;
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name, productName, author, description, main, version }));
  let icon = resolve('assets/app-icon.ico');
  if (win) {
    await extract(hugo, { dir: hugoDir });
    await extract(sass, { dir: stage });
  } else {
    if (process.platform === 'darwin') {
      const expanded = join(stage, 'expanded');
      run('pkgutil', ['--expand-full', hugo, expanded]);
      await cp(join(expanded, 'Payload', 'hugo'), join(hugoDir, 'hugo'));
    } else {
      run('python3', ['packaging/mac.py', 'extract', hugo, join(hugoDir, 'hugo')]);
    }
    run('tar', ['-xzf', sass, '-C', stage]);
    const png = await readFile('assets/app-icon.png');
    const header = Buffer.from('icns....ic08....');
    header.writeUInt32BE(png.length + 16, 4);
    header.writeUInt32BE(png.length + 8, 12);
    icon = join(stage, 'app.icns');
    await writeFile(icon, Buffer.concat([header, png]));
  }
  const [folder] = await packager({
    dir, platform, arch, icon, name: win ? 'HugoManager' : productName,
    appBundleId: 'com.hugomanager.desktop', appVersion: version,
    out: join(stage, 'bundle'), tmpdir: stage, electronVersion, electronZipDir: cache,
    extraResource: [hugoDir, join(stage, 'dart-sass')], prune: false, asar: true, osxSign: false
  });
  if (win) {
    const installer = join(out, 'HugoManager-Windows-x64-Setup.exe');
    const defines = { PRODUCT_NAME: productName, APP_KEY: 'HugoManagerDesktop', APPDIR: folder,
      INSTALLER: installer, VERSION: version, APPICON: icon };
    const prefix = process.platform === 'win32' ? '/' : '-';
    run('makensis', [prefix + 'V2', ...Object.entries(defines).map(([key, value]) => prefix + 'D' + key + '=' + value), 'packaging/windows.nsi']);
  } else {
    const app = join(folder, productName + '.app');
    const zip = join(out, 'HugoManager-macOS-' + arch + '.zip');
    if (process.platform === 'darwin') {
      run('codesign', ['--force', '--deep', '--sign', '-', app]);
      run('codesign', ['--verify', '--deep', '--strict', app]);
      run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
    } else {
      run(process.env.RCODESIGN || 'rcodesign', ['sign', app]);
      run('python3', ['packaging/mac.py', 'zip', app, zip]);
    }
  }
}

for (const arch of targets.length ? targets : [process.arch]) {
  if (!(win && arch === 'x64' || platform === 'darwin' && ['arm64', 'x64'].includes(arch))) {
    throw new Error('Unsupported target ' + platform + ' ' + arch);
  }
  const stage = await mkdtemp(join(out, 'stage-'));
  try {
    await make(stage, arch);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
