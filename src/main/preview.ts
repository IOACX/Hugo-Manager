import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command } from './command.ts';
import { themeArticleUrls } from './routes.ts';
import { themePreviewConfig } from './preview-config.ts';

class PreviewTimeout extends Error {}

export class Preview {
  private child: ChildProcess | null = null;
  private temp = '';

  stop() {
    const child = this.child;
    const temp = this.temp;
    this.child = null;
    this.temp = '';
    if (child && child.exitCode === null && child.signalCode === null) {
      child.once('close', () => { void rm(temp, { recursive: true, force: true }).catch(() => {}); });
      child.kill();
    } else if (temp) {
      void rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  async start(hugo: string, root: string, theme: string, article?: string) {
    try {
      return await this.launch(hugo, root, theme, true, article);
    } catch (error) {
      if (!(error instanceof PreviewTimeout) || process.platform !== 'win32') throw error;
      try {
        return await this.launch(hugo, root, theme, false, article);
      } catch (retryError) {
        const detail = retryError instanceof Error ? retryError.message : String(retryError);
        throw new Error('Hugo 在关闭文件监听后仍无法启动。\n' + detail);
      }
    }
  }

  private async launch(hugo: string, root: string, theme: string, watch: boolean, article?: string) {
    this.stop();
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
        const address = probe.address();
        probe.close(error => {
          if (error || !address || typeof address === 'string') reject(new Error('无法分配预览端口。'));
          else resolve(address.port);
        });
      });
    });
    const temp = await mkdtemp(join(tmpdir(), 'hugo-preview-'));
    this.temp = temp;
    const url = 'http://127.0.0.1:' + port + '/';
    try {
      const { config, notices } = await themePreviewConfig(root, theme, temp, hugo);
      const args = ['server', '--bind', '127.0.0.1', '--port', String(port), '--baseURL', 'http://127.0.0.1/',
        '--renderToMemory', '--buildDrafts', '--buildFuture', '--buildExpired', '--noBuildLock', '--cacheDir', join(temp, 'cache'),
        '--logLevel', 'info', ...(watch ? [] : ['--watch=false']),
        ...(config ? ['--configDir', config] : []),
        ...(theme ? ['--theme', theme] : [])];
      const child = spawn(hugo, args, {
        cwd: root, windowsHide: true, env: { ...process.env, HUGO_RESOURCEDIR: join(temp, 'resources') }
      });
      this.child = child;
      await new Promise<void>((resolve, reject) => {
        let log = '';
        const timeout = setTimeout(() => reject(new PreviewTimeout('Hugo 预览启动超时。\n' + log)), 60_000);
        const fail = (reason: string) => {
          clearTimeout(timeout);
          reject(new Error(reason + '\n' + log));
        };
        const output = (data: Buffer) => {
          log = (log + data.toString()).slice(-12000);
          if (/Web Server is available at/.test(log)) {
            clearTimeout(timeout);
            resolve();
          }
        };
        child.stdout.on('data', output);
        child.stderr.on('data', output);
        child.once('error', () => fail('无法启动 Hugo，请检查设置中的程序路径。'));
        child.once('close', () => fail('Hugo 预览已退出。'));
      });
      if (!watch) notices.push('已关闭文件监听，修改后请重新打开预览');
      const target = article === undefined ? url : await this.articleUrl(hugo, root, theme, url, article, temp, config);
      if (article !== undefined && target === url) notices.push('没有找到可预览的文章，已打开首页');
      return { url: target, notice: notices.join('，') };
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  private async articleUrl(hugo: string, root: string, theme: string, home: string, article: string, temp: string, config?: string) {
    try {
      const args = ['list', 'all', '--environment', 'development', '--noBuildLock', '--logLevel', 'error',
        ...(config ? ['--configDir', config] : [])];
      const output = await command(hugo, args, root, {
        HUGO_BASEURL: home, ...(theme ? { HUGO_THEME: theme } : {}),
        HUGO_CACHEDIR: join(temp, 'cache'), HUGO_RESOURCEDIR: join(temp, 'resources')
      }, 15_000);
      for (const url of themeArticleUrls(output, home, article).slice(0, 5)) {
        const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(2000) });
        if (response.ok) return url;
      }
    } catch { /* the homepage is available even when article URLs cannot be resolved */ }
    return home;
  }

}
