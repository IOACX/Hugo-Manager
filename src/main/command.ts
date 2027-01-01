import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export async function command(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}, timeout = 180_000) {
  try {
    const { stdout } = await execute(file, args, {
      cwd, env: { ...process.env, ...env }, windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout
    });
    return stdout;
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
    if (failure.code === 'ENOENT') throw new Error('找不到程序：' + file + '。请在设置中指定路径。');
    const log = (failure.stderr?.trim() || failure.stdout?.trim() || '命令执行失败')
      .replace(/https?:\/\/[^/\s]+@/gi, 'https://[凭据已隐藏]@');
    throw new Error(log.slice(-12000));
  }
}
