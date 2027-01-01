import type { SyncInput } from '../contracts.ts';

export interface StoredGitHubToken {
  url: string;
  encrypted: string;
}

export function checkGitHubUrl(url: string) {
  if (!/^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+\/?$/.test(url) ||
      new URL(url).href !== url || /(?:github_pat_|ghp_)/i.test(url)) {
    throw new Error('令牌仅适用于 GitHub HTTPS 仓库，请填写所有者/仓库名。');
  }
}

export function checkToken(token: string) {
  if (!/^(?:github_pat_|ghp_)[A-Za-z0-9_]{16,240}$/.test(token)) {
    throw new Error('请粘贴 GitHub 个人访问令牌。请勿填写密码、网址或 SSH 密钥。');
  }
}

export async function syncToken(input: SyncInput, read: (url: string) => Promise<string>) {
  if (!input.useToken) return '';
  checkGitHubUrl(input.url);
  const token = input.token?.trim() || await read(input.url);
  checkToken(token);
  return token;
}

// Only pass credentials to the Git network operation for the selected repository.
// URL-specific extraHeader keeps the secret out of argv, remotes and Git config files.
export function githubEnvironment(url: string, token: string): NodeJS.ProcessEnv {
  checkGitHubUrl(url);
  checkToken(token);
  const prefix = 'http.' + url + '.';
  const header = 'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64');
  return {
    GIT_CONFIG_COUNT: '5',
    GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: prefix + 'followRedirects', GIT_CONFIG_VALUE_1: 'false',
    GIT_CONFIG_KEY_2: prefix + 'sslVerify', GIT_CONFIG_VALUE_2: 'true',
    GIT_CONFIG_KEY_3: prefix + 'extraHeader', GIT_CONFIG_VALUE_3: '',
    GIT_CONFIG_KEY_4: prefix + 'extraHeader', GIT_CONFIG_VALUE_4: header,
    GIT_SSL_NO_VERIFY: undefined, GIT_CURL_VERBOSE: undefined, GIT_TRACE_CURL: undefined,
    GIT_TRACE_REDACT: '1', GIT_TRACE2_CONFIG_PARAMS: undefined, GIT_TRACE2_ENV_VARS: undefined
  };
}
