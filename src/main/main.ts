import { mkdirSync } from 'node:fs';
import type { Actions, ImageItem } from '../contracts.ts';
import { findReferences, imageFormat, imagePattern, localImages, maxImageBytes, saveLocalImage } from './media.ts';
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, safeStorage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { syncToken, type StoredGitHubToken } from './github-auth.ts';
import { command } from './command.ts';
import { projectPath, readOptional, replaceFile } from './files.ts';
import { compareVersions, downloadHugoVersion, ensureHugo, probeHugoVersion } from './hugo.ts';
import { createPage, getFriends, saveFriends, trashPage } from './pages.ts';
import { BlogGit, type PendingPush } from './git.ts';
import { listPosts, loadPost, newPost, renamePost, savePost, trashPost } from './posts.ts';
import { postPermalink, postPermalinks } from './routes.ts';
import { readSiteConfig, saveSiteConfig } from './site-config.ts';
import { Preview } from './preview.ts';
import { themePreviewConfig } from './preview-config.ts';
import { initializeSite, installKanso } from './setup.ts';
import { withThemeCompatibility } from './theme-compatibility.ts';
import { activateTheme, effectiveThemeNames, ensureDraftsExcluded, installTheme, recycleTheme, saveThemeSettings, themeInfo, validateThemeName } from './themes.ts';

const profile = join(app.getPath('appData'), 'HugoManager');
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);

if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([{ scheme: 'hugo-media', privileges: { standard: true, secure: true } }]);

interface Preferences {
  root: string;
  hugo: string;
  git: string;
  recentProjects: string[];
  pending: Record<string, PendingPush>;
  githubTokens: Record<string, StoredGitHubToken>;
}

let window: BrowserWindow | null;
let startupNotice = '';
let preferences: Preferences = {
  root: '', hugo: 'hugo', git: 'git', pending: {}, recentProjects: [],
  githubTokens: {}
};
const sameProject = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const recentProjects = () => [preferences.root, ...preferences.recentProjects.filter(path => !sameProject(path, preferences.root))].filter(Boolean);
let publishing: BlogGit | null = null;
const preview = new Preview();
const selectedImages = new Map<string, { path: string; expires: number }>();

async function readSelectedImage(selectionId: string) {
  const selection = selectedImages.get(selectionId);
  if (!selection || selection.expires <= Date.now()) throw new Error('图片选择已失效，请重新选择。');
  selectedImages.delete(selectionId);
  if ((await stat(selection.path)).size > maxImageBytes) throw new Error('单张图片的上限为 32 MiB。');
  const bytes = await readFile(selection.path);
  imageFormat(bytes);
  return bytes;
}

const settingsPath = () => join(app.getPath('userData'), 'settings.json');

let preferenceWrites: Promise<unknown> = Promise.resolve();
function updatePreferences(patch: Partial<Preferences> | ((current: Preferences) => Partial<Preferences>)) {
  const write = preferenceWrites.then(async () => {
    const updated = { ...preferences, ...(typeof patch === 'function' ? patch(preferences) : patch) };
    await replaceFile(settingsPath(), JSON.stringify(updated, null, 2) + '\n');
    preferences = updated;
  });
  preferenceWrites = write.catch(() => {});
  return write;
}

function root() {
  if (!preferences.root) throw new Error('请先打开 Hugo 博客目录。');
  return preferences.root;
}

async function readGitHubToken(dir: string, url: string) {
  const entry = preferences.githubTokens[dir];
  if (!entry || !url || entry.url !== url) return '';
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(entry.encrypted, 'base64'))).result;
  } catch { throw new Error('无法解密 GitHub 令牌，请重新输入。'); }
}

function storeGitHubToken(dir: string, entry?: StoredGitHubToken) {
  return updatePreferences(current => {
    const githubTokens = { ...current.githubTokens };
    if (entry) githubTokens[dir] = entry;
    else delete githubTokens[dir];
    return { githubTokens };
  });
}

function git() {
  const dir = root();
  if (!publishing || publishing.root !== dir || publishing.executable !== preferences.git) {
    publishing = new BlogGit(dir, preferences.git, url => readGitHubToken(dir, url));
  }
  return publishing;
}

async function pending(value: PendingPush | null) {
  const next = { ...preferences.pending };
  if (value) next[root()] = value;
  else delete next[root()];
  await updatePreferences({ pending: next });
}

const managedHugoDir = () => join(app.getPath('userData'), 'hugo');
const hugoPath = async (value = preferences.hugo) => {
  const cwd = preferences.root || app.getPath('userData');
  const ensured = await ensureHugo(value, process.resourcesPath, managedHugoDir(), cwd);
  return ensured.path;
};

async function validatePublish(directory: string) {
  const hugo = await hugoPath();
  await withThemeCompatibility(directory, '', async () => {
    const rawConfig = await command(hugo, ['config', '--environment', 'production', '--format', 'json', '--logLevel', 'error'], directory);
    const jsonStart = rawConfig.indexOf('{');
    const config = JSON.parse(jsonStart >= 0 ? rawConfig.slice(jsonStart) : rawConfig);
    if ((config.buildDrafts ?? config.builddrafts ?? false) !== false) {
      throw new Error('正式构建仍可能包含草稿。请将 Hugo 配置中的 buildDrafts = false 纳入提交。');
    }
    const { config: configDir } = await themePreviewConfig(directory, '', resolve(directory, '..', '.preview-config'), hugo);
    await command(hugo, [
      '--environment', 'production', '--noBuildLock',
      '--destination', resolve(directory, '..', 'public'),
      '--cacheDir', resolve(directory, '..', 'cache'),
      ...(configDir ? ['--configDir', configDir] : [])
    ], directory, { HUGO_RESOURCEDIR: resolve(directory, '..', 'resources') });
  });
}

type Handlers = { [K in keyof Actions]: (input: Actions[K]['in']) => Actions[K]['out'] | Promise<Actions[K]['out']> };

async function checkImageReferences(item: ImageItem) {
  const references = await findReferences(root(), item.url);
  if (references.length) throw new Error('以下文件仍引用此图片：\n' + references.slice(0, 12).join('\n'));
}

const handlers: Handlers = {
  settings: () => {
    const notice = startupNotice;
    startupNotice = '';
    return {
      root: preferences.root, hugo: preferences.hugo, git: preferences.git,
      recentProjects: recentProjects(),
      ...(notice ? { startupNotice: notice } : {})
    };
  },
  chooseHugo: async () => {
    const result = await dialog.showOpenDialog(window!, {
      title: 'Select Hugo Binary / 选择 Hugo 程序', properties: ['openFile'],
      ...(process.platform === 'win32' ? { filters: [{ name: 'Windows Executable', extensions: ['exe'] }] } : {})
    });
    return result.filePaths[0] ?? '';
  },
  openLink: async value => {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('只能打开 HTTP 或 HTTPS 链接。');
    await shell.openExternal(url.href);
  },
  createPage: kind => createPage(root(), kind),
  deletePage: ({ id, version }) => trashPage(root(), id, version, file => shell.trashItem(file)),
  getFriends: () => getFriends(root()),
  saveFriends: list => saveFriends(root(), list),
  openProject: async recent => {
    let selected = recent;
    if (recent === undefined) {
      const result = await dialog.showOpenDialog(window!, { title: 'Open or Create Hugo Blog / 打开或新建 Hugo 博客', properties: ['openDirectory', 'createDirectory'] });
      if (result.canceled) return '';
      selected = result.filePaths[0];
    } else if (typeof recent !== 'string' || !recentProjects().some(path => sameProject(path, recent))) {
      throw new Error('找不到此博客记录，请重新打开博客目录。');
    }
    const directory = await realpath(selected!).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new Error('博客目录无法访问，请检查磁盘连接或重新打开目录。');
      throw error;
    });
    const config = await projectPath(directory, 'hugo.toml');
    if (!await stat(config).then(info => info.isFile(), () => false)) {
      if (recent !== undefined || (await readdir(directory)).length) {
        throw new Error('请选择含有 hugo.toml 的博客根目录，或选择空文件夹新建博客。');
      }
      await command(await hugoPath(), ['version'], directory);
      await initializeSite(directory);
    }
    const content = await projectPath(directory, 'content');
    if (!await stat(content).then(info => info.isDirectory(), () => false)) {
      throw new Error('所选目录缺少 content 文件夹。');
    }
    preview.stop();
    await updatePreferences({ root: directory, recentProjects: [directory, ...recentProjects().filter(path => !sameProject(path, directory))] });
    return directory;
  },
  checkBuildDrafts: async () => {
    const config = await projectPath(root(), 'hugo.toml');
    const parsed = parseToml(await readFile(config, 'utf8'));
    return parsed.buildDrafts !== false;
  },
  fixBuildDrafts: async () => {
    await ensureDraftsExcluded(root());
  },
  forceClose: () => {
    window?.destroy();
  },
  removeRecentProject: async target => {
    if (typeof target !== 'string' || !target.trim()) throw new Error('请选择要移除的博客记录。');
    const remaining = recentProjects().filter(path => !sameProject(path, target));
    const removingActive = Boolean(preferences.root && sameProject(preferences.root, target));
    const nextRoot = removingActive ? '' : preferences.root;
    if (removingActive) {
      preview.stop();
    }
    const nextPending = { ...preferences.pending };
    for (const key of Object.keys(nextPending)) {
      if (sameProject(key, target)) delete nextPending[key];
    }
    const githubTokens = Object.fromEntries(Object.entries(preferences.githubTokens).filter(([dir]) => !sameProject(dir, target)));
    await updatePreferences({ root: nextRoot, recentProjects: remaining, pending: nextPending, githubTokens });
    return nextRoot;
  },
  saveSettings: async input => {
    await updatePreferences({ hugo: input.hugo.trim() || 'hugo', git: input.git.trim() || 'git' });
  },
  siteConfig: () => readSiteConfig(root()),
  saveSiteConfig: edit => saveSiteConfig(root(), edit),
  checkTools: async ({ hugo, git }) => {
    const cwd = preferences.root || app.getPath('userData');
    const hugoVersion = (await command(await hugoPath(hugo), ['version'], cwd)).trim();
    if (!hugoVersion.includes('+extended')) throw new Error('请使用 Hugo Extended。');
    const gitVersion = (await command(git.trim() || 'git', ['--version'], cwd)).trim();
    return [hugoVersion, gitVersion];
  },
  hugoInfo: async input => {
    const cwd = preferences.root || app.getPath('userData');
    return probeHugoVersion(preferences.hugo, process.resourcesPath, managedHugoDir(), cwd, {
      checkLatest: Boolean(input?.checkLatest)
    });
  },
  upgradeHugo: async input => {
    const cwd = preferences.root || app.getPath('userData');
    const info = await probeHugoVersion(preferences.hugo, process.resourcesPath, managedHugoDir(), cwd, { checkLatest: true });
    if (info.checkError && !info.latestVersion) throw new Error(info.checkError);
    if (!input?.force && info.installed && info.currentVersion && info.latestVersion &&
      compareVersions(info.latestVersion, info.currentVersion) <= 0 && info.source !== 'custom') {
      return { version: info.currentVersion, path: info.path, rawVersion: info.rawVersion, upgraded: false };
    }
    preview.stop();
    const installed = await downloadHugoVersion(managedHugoDir(), { version: info.latestVersion || undefined });
    if (preferences.hugo.trim() && !['hugo', 'hugo.exe'].includes(preferences.hugo.trim().toLowerCase())) {
      await updatePreferences({ hugo: 'hugo' });
    }
    return installed;
  },
  posts: () => listPosts(root()),
  postPublished: id => git().hasPublishedPost(id),
  readPost: id => loadPost(root(), id),
  createPost: ({ title, slug }) => newPost(root(), title, slug),
  savePost: post => savePost(root(), post),
  renamePost: ({ id, name, version }) => renamePost(root(), id, name, version),
  postPermalink: async id => {
    const directory = root();
    const hugo = await hugoPath();
    return (await withThemeCompatibility(directory, '', () => postPermalink(directory, hugo, id))).value;
  },
  postPermalinks: async () => {
    const directory = root();
    const hugo = await hugoPath();
    return (await withThemeCompatibility(directory, '', () => postPermalinks(directory, hugo))).value;
  },
  deletePost: ({ id, version }) => trashPost(root(), id, version, file => shell.trashItem(file)),
  images: filters => localImages(root(), filters),
  chooseImages: async options => {
    const result = await dialog.showOpenDialog(window!, {
      properties: options?.single ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'ico'] }]
    });
    const now = Date.now();
    for (const [id, file] of selectedImages) if (file.expires <= now) selectedImages.delete(id);
    return result.filePaths.map(path => {
      const selectionId = randomUUID();
      selectedImages.set(selectionId, { path, expires: now + 60 * 60 * 1000 });
      return { name: basename(path), selectionId };
    });
  },
  readSelectedImage,
  addImage: async input => {
    const directory = root();
    if (!sameProject(directory, input.root)) throw new Error('博客已切换，请返回原博客后重新添加站内图片。');
    const bytes = 'selectionId' in input ? await readSelectedImage(input.selectionId) : input.bytes;
    if (bytes.byteLength > maxImageBytes) throw new Error('单张图片的上限为 32 MiB。');
    return saveLocalImage(directory, bytes);
  },
  deleteImage: async image => {
    const item = (await localImages(root())).find(candidate => candidate.id === image.id);
    if (!item) throw new Error('找不到图片，请刷新图片库。');
    await checkImageReferences(item);
    await shell.trashItem(await projectPath(root(), item.id));
    return true;
  },
  themes: async () => {
    const directory = root();
    const effective = await effectiveThemeNames(directory, await hugoPath()).catch(() => []);
    return themeInfo(directory, effective);
  },
  deleteTheme: async name => {
    const directory = root();
    const effective = await effectiveThemeNames(directory, await hugoPath()).catch((error: Error) => {
      throw new Error('Hugo 无法确认正在使用的主题。请先修正站点配置。\n' + error.message);
    });
    await recycleTheme(directory, name, effective, async path => {
      preview.stop();
      await shell.trashItem(path);
    });
  },
  preview: async ({ theme: name, article }) => {
    if (name) await validateThemeName(root(), name);
    const hugo = await hugoPath();
    const directory = root();
    const { value: { url, notice }, repair } = await withThemeCompatibility(directory, name, () => preview.start(hugo, directory, name, article));
    await shell.openExternal(url);
    return [repair, notice].filter(Boolean).join('，');
  },
  activateTheme: async name => {
    const hugo = await hugoPath();
    const directory = root();
    const { value: notice, repair } = await withThemeCompatibility(directory, name, () => activateTheme(directory, hugo, name));
    return [repair, notice].filter(Boolean).join('，');
  },
  importTheme: async source => {
    if (source === 'builtin:kanso') {
      await installKanso(root());
      return true;
    }
    if (source.trim()) {
      await installTheme(root(), preferences.git, source.trim(), true);
      return true;
    }
    const result = await dialog.showOpenDialog(window!, { title: 'Select Hugo Theme Folder / 选择 Hugo 主题文件夹', properties: ['openDirectory'] });
    if (result.canceled) return false;
    await installTheme(root(), preferences.git, result.filePaths[0], false);
    return true;
  },
  saveThemeSettings: values => saveThemeSettings(root(), values),
  syncSettings: async () => {
    const repo = git();
    const config = await repo.syncSettings();
    return { ...config, hasToken: preferences.githubTokens[repo.root]?.url === config.url,
      hasHelper: await repo.hasCredentialHelper() };
  },
  forgetGitHubToken: () => storeGitHubToken(root()),
  testSync: async input => {
    const repo = git();
    return repo.testSync(input, await syncToken(input, url => readGitHubToken(repo.root, url)));
  },
  saveSync: async input => {
    const repo = git();
    if (preferences.pending[repo.root]) throw new Error('请先处理待推送的提交。');
    const token = await syncToken(input, url => readGitHubToken(repo.root, url));
    let entry: StoredGitHubToken | undefined;
    if (token) {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('系统加密不可用，无法保存 GitHub 令牌。');
      await repo.testSync(input, token);
      entry = { url: input.url, encrypted: (await safeStorage.encryptStringAsync(token)).toString('base64') };
    }
    await repo.saveSync(input);
    if (entry || preferences.githubTokens[repo.root]) await storeGitHubToken(repo.root, entry);
  },
  gitHistory: cursor => git().history(cursor),
  gitCommit: hash => git().showCommit(hash),
  gitStatus: () => git().status(preferences.pending[root()]?.head ?? '', () => pending(null)),
  gitPull: () => git().pull(),
  gitPush: () => git().push(() => pending(null)),
  gitTrustRepo: () => git().trustRepo(),
  clearPendingPush: () => pending(null),
  review: paths => git().review(paths),
  publish: ({ ticket, message }) => git().publish(ticket, message, validatePublish, pending),
  retryPush: () => {
    const saved = preferences.pending[root()];
    if (!saved) throw new Error('没有待重试的推送。');
    return git().retry(saved, pending);
  }
};

const serialized = new Set<keyof Actions>(['openProject', 'checkBuildDrafts', 'fixBuildDrafts', 'removeRecentProject', 'saveSettings', 'saveSiteConfig', 'createPost', 'savePost', 'addImage',
  'images', 'deleteImage', 'upgradeHugo', 'deletePost', 'deletePage', 'renamePost', 'createPage', 'saveFriends', 'preview', 'activateTheme', 'importTheme', 'deleteTheme', 'saveThemeSettings',
  'forgetGitHubToken', 'saveSync', 'testSync', 'syncSettings', 'gitPull', 'gitPush', 'gitTrustRepo', 'clearPendingPush', 'review', 'publish', 'retryPush']);
let queue: Promise<unknown> = Promise.resolve();

app.whenReady().then(async () => {
  if (app.isPackaged) {
    process.env.PATH = join(process.resourcesPath, 'dart-sass') + delimiter + (process.env.PATH ?? '');
  }
  if (process.platform === 'darwin') {
    process.env.PATH += ':/opt/homebrew/bin:/usr/local/bin';
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else Menu.setApplicationMenu(null);
  try {
    const saved = await readOptional(settingsPath());
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<Preferences>;
      preferences = {
        ...preferences,
        ...parsed,
      };
    }
  } catch {
    startupNotice = '无法读取应用设置，已使用默认设置。';
  }

  protocol.handle('hugo-media', async request => {
    try {
      const url = new URL(request.url);
      const id = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname !== 'static' || !/^(?:static|content)\//.test(id) || !imagePattern.test(id)) return new Response(null, { status: 404 });
      const file = await projectPath(root(), id);
      return net.fetch(pathToFileURL(file).href);
    } catch { return new Response(null, { status: 404 }); }
  });

  ipcMain.handle('hugo-manager', (event, action: keyof Actions, input) => {
    if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame ||
      !Object.hasOwn(handlers, action)) throw new Error('无效的应用操作。');
    const handler = handlers[action] as (value: unknown) => unknown;
    if (!serialized.has(action)) return handler(input);
    const result = queue.then(() => handler(input));
    queue = result.catch(() => {});
    return result;
  });

  window = new BrowserWindow({
    title: 'Hugo Manager', icon: join(__dirname, 'ui', process.platform === 'win32' ? 'app-icon.ico' : 'app-icon.png'), width: 1280, height: 880, minWidth: 320, minHeight: 480,
    backgroundColor: '#fafafa',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-prevent-unload', () => {
    window?.webContents.send('app:confirm-close');
  });
  window.webContents.on('will-navigate', event => event.preventDefault());
  await window.loadFile(join(__dirname, 'ui/index.html'));
});

app.on('second-instance', () => {
  if (window?.isMinimized()) window.restore();
  window?.focus();
});
app.on('before-quit', () => preview.stop());
app.on('window-all-closed', () => app.quit());
