import { randomUUID } from 'node:crypto';
import { access, constants, copyFile, rename, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import type { GitCommit, GitFile, GitHistory, GitStatus, SyncSettings } from '../contracts.ts';
import { githubEnvironment } from './github-auth.ts';
import { command } from './command.ts';
import { digest, projectPath, readOptional, walk } from './files.ts';
import { hasReference, staticUrl } from './media.ts';
import { splitPost } from './posts.ts';

export interface PendingPush {
  head: string;
  parent: string;
  branch: string;
  remote: string;
  ref: string;
}

interface Selection {
  paths: string[];
  base: string;
  tree: string;
}

const uploadedImage = /^static\/images\/[a-f0-9-]{36}\.(?:png|jpe?g|gif|webp|avif|ico)$/i;
const localImageRef = /(?<![a-zA-Z0-9._~:/-])\/images\/[a-f0-9-]{36}\.(?:png|jpe?g|gif|webp|avif|ico)/gi;
const postFile = /^content\/.+\.md$/i;
const allowed = /^(?:content\/|static\/|assets\/|config\/|themes\/|layouts\/|data\/|i18n\/|archetypes\/|hugo\.(?:toml|ya?ml|json)$|config\.(?:toml|ya?ml|json)$)/;
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const historyPageSize = 30;

function isDraftMarkdown(source: string): boolean {
  const trimmed = source.replace(/^\uFEFF/, '');
  const tomlMatch = /^\+\+\+[ \t]*\r?\n([\s\S]*?)\r?\n\+\+\+[ \t]*(?:\r?\n|$)/.exec(trimmed);
  if (tomlMatch) {
    const parsed = parseToml(tomlMatch[1]);
    return parsed.draft === true;
  }
  return splitPost(source).fields.draft;
}

function formatGitError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/detected dubious ownership/i.test(message)) {
    return new Error('Git 提示此博客目录所有权异常（dubious ownership）。请点击「信任此仓库目录」，或在终端运行 git config --global --add safe.directory 后重试。');
  }
  if (/Author identity unknown|Please tell me who you are/i.test(message)) {
    return new Error('尚未配置 Git 用户名和邮箱。请在终端运行：\ngit config --global user.name "你的名字"\ngit config --global user.email "你的邮箱"');
  }
  if (/Authentication failed|could not read Username|Permission denied \(publickey\)/i.test(message)) {
    return new Error('Git 远端认证失败，请在同步配置中检查 GitHub 令牌、SSH 密钥或系统凭据。');
  }
  return error instanceof Error ? error : new Error(message);
}

function validAddress(value: string, proxy = false) {
  if (!value || /github_pat_|ghp_/i.test(value) || /[\s\\?#]/.test(value)) return false;
  if (!proxy && /^git@[\w.-]+:[\w./-]+$/.test(value)) return true;
  try {
    const url = new URL(value);
    if (url.username || url.password || !url.hostname) return false;
    return proxy ? ['http:', 'https:'].includes(url.protocol) && url.pathname === '/'
      : value.startsWith('https://') && url.pathname !== '/';
  } catch { return false; }
}

export class BlogGit {
  private readonly reviews = new Map<string, Selection>();

  readonly root: string;
  readonly executable: string;

  private readonly readToken?: (url: string) => Promise<string>;

  constructor(root: string, executable: string, readToken?: (url: string) => Promise<string>) {
    this.readToken = readToken;
    this.root = root;
    this.executable = executable;
  }

  private async git(args: string[], env: NodeJS.ProcessEnv = {}) {
    try {
      return await command(this.executable, ['-c', 'core.quotepath=false', '--literal-pathspecs', ...args], this.root, {
        GIT_TERMINAL_PROMPT: '0', ...env
      });
    } catch (error) {
      throw formatGitError(error);
    }
  }

  async hasCredentialHelper() {
    return Boolean((await this.git(['config', '--get-urlmatch', 'credential.helper', 'https://github.com'])
      .catch(() => '')).trim());
  }

  private async authenticated(args: string[], url: string, token: string) {
    const env = githubEnvironment(url, token);
    try { return await this.git(args, env); }
    catch (error) {
      const text = error instanceof Error ? error.message : '';
      // Never relay raw output from a credential-bearing subprocess.
      if (/non-fast-forward|fetch first|rejected.*behind/i.test(text)) throw new Error('远端已有更新，请先拉取并检查本地改动。');
      if (/could not resolve|failed to connect|timed out/i.test(text)) throw new Error('无法连接 GitHub，请检查网络及代理。');
      throw new Error('GitHub 请求失败，请检查仓库、令牌有效期、Contents 权限和分支规则。');
    }
  }

  private async network(args: string[], remote: string) {
    if (!this.readToken || !/^hugo-[a-f0-9]{16}$/.test(remote)) return this.git(args);
    const url = await this.configValue('remote.' + remote + '.url');
    const token = await this.readToken(url);
    if (!token) return this.git(args);
    const effective = (await this.git(['remote', 'get-url', ...(args[0] === 'push' ? ['--push'] : []), '--all', remote])).trim();
    if (effective !== url) throw new Error('Git 远端地址已被改写，已停止使用令牌。');
    return this.authenticated(args, url, token);
  }

  async trustRepo() {
    const target = resolve(this.root).replaceAll('\\', '/');
    await command(this.executable, ['config', '--global', '--add', 'safe.directory', target], this.root, {
      GIT_TERMINAL_PROMPT: '0'
    });
  }

  private async checkRoot() {
    const top = (await this.git(['rev-parse', '--show-toplevel'])).trim();
    const actual = resolve(top);
    const expected = resolve(this.root);
    if ((process.platform === 'win32' ? actual.toLowerCase() : actual) !==
        (process.platform === 'win32' ? expected.toLowerCase() : expected)) {
      throw new Error('请打开博客 Git 仓库的根目录。');
    }
  }

  private async configValue(key: string) {
    return (await this.git(['config', '--get', key]).catch(() => '')).trim();
  }

  async syncSettings(): Promise<SyncSettings> {
    await this.checkRoot();
    const local = (await this.git(['branch', '--show-current'])).trim();
    if (!local) throw new Error('请先切换到本地分支。');
    const remote = await this.configValue('branch.' + local + '.remote') || 'origin';
    const url = await this.configValue('remote.' + remote + '.url');
    const proxy = await this.configValue('remote.' + remote + '.proxy');
    return {
      local, url: validAddress(url) ? url : '',
      branch: (await this.configValue('branch.' + local + '.merge')).replace(/^refs\/heads\//, '') || local,
      name: await this.configValue('user.name'), email: await this.configValue('user.email'),
      proxy: validAddress(proxy, true) ? proxy : ''
    };
  }

  private async validateSync(input: SyncSettings) {
    await this.checkRoot();
    const local = (await this.git(['branch', '--show-current'])).trim();
    if (!local || local !== input.local) throw new Error('本地分支已变化，请刷新配置。');
    if (!validAddress(input.url)) throw new Error('请输入不含密码或令牌的 HTTPS 或 git@ 主机仓库地址。');
    if (input.proxy && !validAddress(input.proxy, true)) throw new Error('请输入不含凭据的 HTTP 或 HTTPS 代理地址。');
    if (!input.branch || input.branch.startsWith('-')) throw new Error('无效的远端分支。');
    await this.git(['check-ref-format', 'refs/heads/' + input.branch]);
  }

  async testSync(input: SyncSettings, token = '') {
    await this.validateSync(input);
    const args = ['-c', 'http.proxy=' + input.proxy, 'ls-remote', '--heads', '--', input.url, 'refs/heads/' + input.branch];
    if (token && (await this.git(['ls-remote', '--get-url', '--', input.url])).trim() !== input.url) {
      throw new Error('Git 远端地址已被改写，已停止使用令牌。');
    }
    const output = token ? await this.authenticated(args, input.url, token) : await this.git(args);
    return Boolean(output.trim());
  }

  async saveSync(input: SyncSettings) {
    await this.validateSync(input);
    if (!input.name.trim() || /[<>\r\n]/.test(input.name) || !/^[^<>\s@]+@[^<>\s@]+$/.test(input.email)) {
      throw new Error('请填写有效的提交用户名和邮箱。');
    }
    // Keep other branches and origin intact. Publish the complete config atomically.
    const common = (await this.git(['rev-parse', '--git-common-dir'])).trim();
    const file = resolve(this.root, common, 'config');
    const lock = file + '.lock';
    await copyFile(file, lock, constants.COPYFILE_EXCL);
    try {
      const remote = 'hugo-' + digest(input.url + '\n' + input.proxy).slice(0, 16);
      const prefix = 'remote.' + remote + '.';
      const branch = 'branch.' + input.local + '.';
      const values = {
        [prefix + 'url']: input.url,
        [prefix + 'fetch']: '+refs/heads/*:refs/remotes/' + remote + '/*',
        [prefix + 'proxy']: input.proxy,
        [branch + 'remote']: remote, [branch + 'merge']: 'refs/heads/' + input.branch,
        'user.name': input.name.trim(), 'user.email': input.email
      };
      if (await this.configValue(prefix + 'pushurl')) throw new Error('此远端另有推送地址，请先检查 Git 配置。');
      for (const [key, value] of Object.entries(values)) {
        await this.git(['config', '--file', lock, '--replace-all', key, value]);
      }
      await rename(lock, file);
      this.reviews.clear();
    } finally {
      await rm(lock, { force: true });
    }
  }

  private async identity(allowMissingUpstream = false) {
    await this.checkRoot();
    const branch = (await this.git(['branch', '--show-current'])).trim();
    if (!branch) throw new Error('请先在 Git 中切换到要发布的分支。');
    const localRef = 'refs/heads/' + branch;
    const raw = await this.git(['for-each-ref', '--format=%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)', localRef]);
    let [upstream, remote, ref] = raw.trimEnd().split('\0');

    // A newly configured target may have no tracking ref until the first fetch.
    if (remote?.startsWith('hugo-') && ref?.startsWith('refs/heads/')) {
      const tracking = 'refs/remotes/' + remote + '/' + ref.slice(11);
      if (!await this.git(['show-ref', '--verify', '--quiet', tracking]).then(() => true, () => false)) {
        if (allowMissingUpstream) upstream = '';
      }
    }

    // Auto-detect origin/<branch> if tracking branch exists locally but upstream wasn't explicitly set
    if ((!upstream && !remote?.startsWith('hugo-')) || !remote || !ref?.startsWith('refs/heads/')) {
      const remotes = (await this.git(['remote'])).trim().split(/\r?\n/).filter(Boolean);
      const preferredRemote = remotes.includes('origin') ? 'origin' : remotes[0] ?? '';
      if (preferredRemote) {
        const remoteTracking = 'refs/remotes/' + preferredRemote + '/' + branch;
        const hasTracking = await this.git(['show-ref', '--verify', '--quiet', remoteTracking]).then(() => true, () => false);
        if (hasTracking) {
          await this.git(['branch', '--set-upstream-to=' + preferredRemote + '/' + branch, branch]).catch(() => {});
          upstream = preferredRemote + '/' + branch;
          remote = preferredRemote;
          ref = 'refs/heads/' + branch;
        } else if (allowMissingUpstream) {
          upstream = '';
          remote = preferredRemote;
          ref = 'refs/heads/' + branch;
        }
      }
      if (!allowMissingUpstream && (!upstream || !remote || !ref?.startsWith('refs/heads/'))) {
        throw new Error('请先为此分支配置 Git 上游。');
      }
    }

    const head = (await this.git(['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => '')).trim();
    if (!head && !allowMissingUpstream) {
      throw new Error('当前分支还没有任何提交，请先完成首次提交。');
    }
    return { branch, upstream: upstream ?? '', remote: remote ?? '', ref: ref ?? ('refs/heads/' + branch), head };
  }

  async history(cursor: { head: string; offset: number }): Promise<GitHistory> {
    try {
      await this.checkRoot();
    } catch (error) {
      if (error instanceof Error && /not a git repository/i.test(error.message)) throw new Error('此博客目录还没有 Git 仓库。');
      throw error;
    }
    if ((cursor.head && !shaPattern.test(cursor.head)) || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0) {
      throw new Error('无效的 Git 历史分页。');
    }
    const branch = (await this.git(['branch', '--show-current'])).trim();
    const head = cursor.head || (await this.git(['rev-parse', '--verify', '--quiet', 'HEAD']).catch(error => {
      if (error instanceof Error && error.message === '命令执行失败') return '';
      throw error;
    })).trim();
    if (!head) return { branch, head, commits: [], nextOffset: null };
    const raw = await this.git(['--no-pager', 'log', '-z', '--no-color', '--no-notes',
      '--skip=' + cursor.offset, '--max-count=' + (historyPageSize + 1), '--format=%H%x00%h%x00%an%x00%aI%x00%s', head, '--']);
    const records = raw.split('\0');
    if (records.at(-1) === '') records.pop();
    const commits: GitCommit[] = [];
    for (let index = 0; index + 4 < records.length; index += 5) {
      const [hash, shortHash, author, date, subject] = records.slice(index, index + 5);
      if (shaPattern.test(hash)) commits.push({ hash, shortHash, author, date, subject });
    }
    return { branch, head, commits: commits.slice(0, historyPageSize),
      nextOffset: commits.length > historyPageSize ? cursor.offset + historyPageSize : null };
  }

  async showCommit(hash: string) {
    if (!shaPattern.test(hash)) throw new Error('无效的 Git 提交编号。');
    await this.checkRoot();
    return this.git(['--no-pager', 'show', '--stat', '--summary', '--patch', '--diff-merges=first-parent', '--no-color', '--no-notes', '--no-ext-diff', '--no-textconv',
      '--format=fuller', hash + '^{commit}', '--']);
  }

  async hasPublishedPost(id: string) {
    const path = 'content/' + id;
    if (!postFile.test(path)) return false;
    await projectPath(this.root, path);
    try {
      await this.identity();
      await this.git(['cat-file', '-e', '@{upstream}:' + path]);
      await this.git(['diff', '--quiet', '@{upstream}', '--', path]);
      return true;
    } catch { return false; }
  }

  private async changedFiles(): Promise<GitFile[]> {
    const records = (await this.git(['status', '--porcelain=v1', '-z', '--no-renames', '-uall'])).split('\0').filter(Boolean);
    const files: GitFile[] = [];
    for (const record of records) {
      const path = record.slice(3);
      const status = record.slice(0, 2);
      // Skip nested git repository directory markers ending with '/'
      if (!path || path.endsWith('/') || !allowed.test(path)) continue;
      // File staged as added then deleted from working tree (doesn't exist in HEAD or worktree)
      if (status === 'AD') continue;
      const removed = status[1] === 'D' || (status[0] === 'D' && status[1] === ' ');
      const conflict = status.includes('U') || status === 'AA' || status === 'DD';
      const change = conflict ? 'conflict' : removed ? 'deleted' : /[A?]/.test(status) ? 'added' : 'modified';
      let reason: GitFile['reason'] = conflict ? 'conflict' : undefined;
      if (!reason) {
        try {
          const file = await projectPath(this.root, path);
          if (!removed) {
            if (postFile.test(path)) {
              if (isDraftMarkdown(await readFile(file, 'utf8'))) reason = 'draft';
            } else {
              await access(file, constants.R_OK);
            }
          }
        } catch {
          reason = 'unreadable';
        }
      }
      files.push({ path, status, change, eligible: !reason, ...(reason ? { reason } : {}) });
    }
    return files;
  }

  private async aheadBehind(head: string, upstream: string): Promise<{ ahead: number; behind: number }> {
    if (!head || !upstream) return { ahead: 0, behind: 0 };
    try {
      const upstreamSha = (await this.git(['rev-parse', '--verify', '--quiet', '@{upstream}'])).trim();
      if (!upstreamSha || upstreamSha === head) return { ahead: 0, behind: 0 };
      const [ahead, behind] = (await this.git(['rev-list', '--left-right', '--count', head + '...' + upstreamSha]))
        .trim().split(/\s+/).map(Number);
      return { ahead: Number.isFinite(ahead) ? ahead : 0, behind: Number.isFinite(behind) ? behind : 0 };
    } catch {
      return { ahead: 0, behind: 0 };
    }
  }

  async status(pending = '', clearStalePending?: () => Promise<void>): Promise<GitStatus> {
    const info = await this.identity(true);
    let activePending = pending;
    if (activePending) {
      const upstreamSha = info.upstream
        ? (await this.git(['rev-parse', '--verify', '--quiet', '@{upstream}']).catch(() => '')).trim()
        : '';
      // Automatically clear stale pending push if already pushed or HEAD moved away
      if (info.head !== activePending || (upstreamSha && upstreamSha === activePending)) {
        activePending = '';
        await clearStalePending?.();
      }
    }
    const { ahead, behind } = await this.aheadBehind(info.head, info.upstream);
    const files = await this.changedFiles();
    const eligible = files.filter(file => file.eligible);
    const newImages = new Set(eligible.filter(file => file.change === 'added' && uploadedImage.test(file.path))
      .map(file => file.path));
    const suggested = new Set(eligible.filter(file => !newImages.has(file.path)).map(file => file.path));
    if (newImages.size) {
      const content = await projectPath(this.root, 'content');
      for (const file of await walk(content)) {
        if (!file.toLowerCase().endsWith('.md')) continue;
        const source = await readOptional(file);
        try {
          if (isDraftMarkdown(source)) continue;
        } catch { continue; }
        for (const image of newImages) {
          if (!hasReference(source, staticUrl(image))) continue;
          suggested.add(image);
          newImages.delete(image);
        }
        if (!newImages.size) break;
      }
    }
    return {
      branch: info.branch,
      upstream: info.upstream,
      remote: info.remote,
      ahead,
      behind,
      files: files.map(file => newImages.has(file.path) ? { ...file, reason: 'unreferenced' } : file),
      pending: activePending,
      suggested: [...suggested]
    };
  }

  async pull(): Promise<string> {
    const info = await this.identity(false);
    await this.network(['fetch', '--', info.remote], info.remote);
    const { ahead, behind } = await this.aheadBehind(info.head, info.upstream);
    if (behind === 0) return '本地已经是最新版本，无需拉取。';
    if (ahead > 0) {
      throw new Error('本地领先 ' + ahead + ' 个提交且落后远端 ' + behind + ' 个提交，已产生分叉。请先在 Git 中合并或变基后再同步。');
    }
    await this.network(['pull', '--ff-only', '--', info.remote, info.ref], info.remote);
    return '已成功拉取远端 ' + behind + ' 个新提交。';
  }

  async push(clearPending?: () => Promise<void>): Promise<string> {
    const info = await this.identity(true);
    if (!info.remote) throw new Error('尚未配置 Git 远端仓库（remote），请先在 Git 中添加 remote origin。');
    if (!info.head) throw new Error('当前分支还没有可推送的提交。');
    if (!info.upstream) {
      await this.network(['push', '-u', '--', info.remote, info.branch + ':' + info.ref], info.remote);
      await clearPending?.();
      return '已关联上游并推送到 ' + info.remote + '/' + info.ref.slice(11);
    }
    await this.network(['fetch', '--', info.remote], info.remote);
    const { ahead, behind } = await this.aheadBehind(info.head, info.upstream);
    if (behind > 0) {
      throw new Error('本地落后远端 ' + behind + ' 个提交，请先点击「拉取远端更新」后再推送。');
    }
    if (ahead === 0) {
      await clearPending?.();
      return '本地与远端已同步，无需推送。';
    }
    await this.network(['push', '--', info.remote, info.head + ':' + info.ref], info.remote);
    await clearPending?.();
    return '已推送 ' + ahead + ' 个提交到 ' + info.upstream;
  }

  private async candidate(paths: string[], base: string, temp: string) {
    const env = { GIT_INDEX_FILE: join(temp, 'index') };
    const pathspec = join(temp, 'paths');
    await writeFile(pathspec, paths.join('\0') + '\0');
    const pathArguments = ['--pathspec-from-file=' + pathspec, '--pathspec-file-nul'];
    if (base) await this.git(['read-tree', base], env);
    await this.git(['add', '-A', ...pathArguments], env);
    const tree = (await this.git(['write-tree'], env)).trim();
    return { env, tree, pathArguments };
  }

  private async hydrateSnapshotThemes(snapshot: string) {
    const sourceThemes = join(this.root, 'themes');
    const entries = await readdir(sourceThemes, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const targetTheme = join(snapshot, 'themes', entry.name);
      const existingFiles = await readdir(targetTheme).catch(() => []);
      if (existingFiles.length === 0) {
        await mkdir(targetTheme, { recursive: true });
        await cp(join(sourceThemes, entry.name), targetTheme, {
          recursive: true,
          filter: src => !/(?:^|[\\/])\.git(?:[\\/]|$)/.test(src)
        }).catch(() => {});
      }
    }
  }

  async review(requested: string[]) {
    const paths = [...new Set(requested)].sort();
    if (!paths.length) throw new Error('请选择要发布的文件。');
    const valid = new Set((await this.changedFiles()).filter(file => file.eligible).map(file => file.path));
    if (paths.some(path => !valid.has(path))) throw new Error('所选文件已变更，或包含草稿。请刷新列表。');
    const { head: base } = await this.identity(true);
    if (!base) throw new Error('当前分支还没有首次提交，请先在 Git 中初始化提交。');
    const temp = await mkdtemp(join(tmpdir(), 'hugo-git-review-'));
    try {
      const { tree } = await this.candidate(paths, base, temp);
      const diff = await this.git(['diff', '--no-ext-diff', '--no-textconv', '--stat', '--patch', base, tree]);
      if (!diff.trim()) throw new Error('所选文件没有可提交的改动。');
      const ticket = randomUUID();
      this.reviews.clear();
      this.reviews.set(ticket, { paths, base, tree });
      return { diff, ticket };
    } finally { await rm(temp, { recursive: true, force: true }); }
  }

  async publish(ticket: string, message: string, validate: (candidate: string) => Promise<void>,
    savePending: (pending: PendingPush | null) => Promise<void>) {
    const reviewed = this.reviews.get(ticket);
    if (!reviewed || !message.trim()) throw new Error('请先查看改动并填写提交说明。');
    const info = await this.identity(true);
    if (!info.remote) throw new Error('尚未配置 Git 远端仓库（remote），无法推送。');
    if (reviewed.base !== info.head) throw new Error('本地提交已变化，请重新查看差异。');

    if (info.upstream) {
      await this.network(['fetch', '--', info.remote], info.remote);
      const { ahead, behind } = await this.aheadBehind(info.head, info.upstream);
      if (ahead && behind) {
        throw new Error('本地领先 ' + ahead + ' 个提交，同时落后上游 ' + behind + ' 个提交。请先在 Git 中合并或变基，检查结果后再推送。');
      }
      if (behind) {
        throw new Error('本地落后上游 ' + behind + ' 个提交。请先点击上方「拉取远端」按钮同步更新后再重新发布。');
      }
      if (ahead) {
        throw new Error('本地领先上游 ' + ahead + ' 个提交。请先点击上方「直接推送」按钮推送已有提交，或点击「重试推送」后再发布新改动。');
      }
    }

    const temp = await mkdtemp(join(tmpdir(), 'hugo-git-publish-'));
    let newlyStagedFile = '';
    try {
      const { env, tree, pathArguments } = await this.candidate(reviewed.paths, info.head, temp);
      if (tree !== reviewed.tree) throw new Error('所选文件已被修改，请重新查看差异。');
      const snapshot = join(temp, 'site');
      await mkdir(snapshot);
      await this.git(['checkout-index', '--all', '--prefix=' + snapshot.replaceAll('\\', '/') + '/'], env);
      await this.hydrateSnapshotThemes(snapshot);

      for (const path of reviewed.paths) {
        if (!postFile.test(path)) continue;
        const source = await readOptional(await projectPath(snapshot, path));
        if (source && isDraftMarkdown(source)) throw new Error('所选文件含有草稿：' + path);
        if (source) {
          const references = [...source.matchAll(localImageRef)];
          for (const [url] of references) {
            await readFile(await projectPath(snapshot, 'static' + url))
              .catch(() => { throw new Error('请同时选择文章引用的本地图片：' + url); });
          }
        }
      }
      for (const path of reviewed.paths.filter(path => path.startsWith('static/'))) {
        const present = await this.git(['ls-tree', tree, '--', path]);
        if (!present.trim() && await this.git(['grep', '-F', '-l', '-e', staticUrl(path), tree,
          '--', 'content', 'config', 'data', 'layouts', 'themes', 'assets']).catch(error => {
          if (error instanceof Error && error.message === '命令执行失败') return '';
          throw error;
        })) throw new Error('将发布的站点仍在使用图片：' + path);
      }

      await validate(snapshot);

      const latest = await this.identity(true);
      if (latest.head !== info.head || latest.branch !== info.branch || latest.remote !== info.remote || latest.ref !== info.ref) {
        throw new Error('构建期间 Git 分支已变化，请重新查看差异。');
      }
      await rm(env.GIT_INDEX_FILE, { force: true });
      if ((await this.candidate(reviewed.paths, info.head, temp)).tree !== tree) {
        throw new Error('构建期间文件已变化，请重新查看差异。');
      }

      const untracked = new Set((await this.git(['ls-files', '--others', '--exclude-standard', '-z'])).split('\0'));
      const newlyStaged = reviewed.paths.filter(path => untracked.has(path));
      if (newlyStaged.length) {
        newlyStagedFile = join(temp, 'new-paths');
        await writeFile(newlyStagedFile, newlyStaged.join('\0') + '\0');
        await this.git(['add', '-N', '--pathspec-from-file=' + newlyStagedFile, '--pathspec-file-nul']);
      }
      await this.git(['commit', '--only', '-m', message.trim(), ...pathArguments]);
      newlyStagedFile = '';

      const commit = (await this.git(['rev-parse', 'HEAD'])).trim();
      const committedTree = (await this.git(['rev-parse', 'HEAD^{tree}'])).trim();
      const parent = (await this.git(['rev-parse', 'HEAD^'])).trim();
      this.reviews.delete(ticket);
      if (committedTree !== tree || parent !== info.head) {
        throw new Error('提交与已验证快照不一致。提交已留在本地，请在 Git 中检查。');
      }
      const pending = { head: commit, parent, branch: info.branch, remote: info.remote, ref: info.ref };
      await savePending(pending);
      return await this.retry(pending, savePending);
    } finally {
      try {
        if (newlyStagedFile) {
          await this.git(['restore', '--staged', '--pathspec-from-file=' + newlyStagedFile, '--pathspec-file-nul']).catch(() => {});
        }
      } finally { await rm(temp, { recursive: true, force: true }); }
    }
  }

  async retry(pending: PendingPush, savePending: (pending: PendingPush | null) => Promise<void>) {
    const info = await this.identity(true);
    if (!shaPattern.test(pending.head) || info.head !== pending.head || info.branch !== pending.branch ||
      info.remote !== pending.remote || info.ref !== pending.ref) {
      throw new Error('分支或提交已变化，请在 Git 中检查本地提交或清除待推送状态。');
    }
    if (!info.upstream) {
      await this.network(['push', '-u', '--', info.remote, pending.head + ':' + info.ref], info.remote);
      await savePending(null);
      return pending.head;
    }
    await this.network(['fetch', '--', info.remote], info.remote);
    const upstream = (await this.git(['rev-parse', '@{upstream}'])).trim();
    if (upstream === pending.head) {
      await savePending(null);
      return pending.head;
    }
    const fastForward = upstream === pending.parent ||
      await this.git(['merge-base', '--is-ancestor', upstream, pending.head]).then(() => true, () => false);
    if (fastForward) {
      await this.network(['push', '--', info.remote, pending.head + ':' + info.ref], info.remote);
    } else {
      throw new Error('远端分支已有新提交（发生分叉），请先在 Git 中合并或变基。本地提交已保留。');
    }
    await savePending(null);
    return pending.head;
  }
}
