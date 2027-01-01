import { useEffect, useState } from 'react';
import type { SyncSettings } from '../contracts.ts';
import { useI18n } from './i18n.ts';

const hosts = ['github.com', 'gitee.com', 'gitlab.com', ''];
const names = ['GitHub', 'Gitee', 'GitLab'];

export function SyncForm({ busy, run, notify, openBlog }: {
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
  notify: (message: string) => void;
  openBlog: () => void;
}) {
  const { tr } = useI18n();
  const [data, setData] = useState<SyncSettings>();
  const [error, setError] = useState('');
  const [host, setHost] = useState('');
  const [auth, setAuth] = useState<'token' | 'system' | 'ssh'>('system');
  const [token, setToken] = useState('');
  const [savedUrl, setSavedUrl] = useState('');
  const ssh = auth === 'ssh';
  const [proxy, setProxy] = useState(false);
  const [site, setSite] = useState('');
  const [result, setResult] = useState('');
  useEffect(() => {
    let active = true;
    void window.manager('syncSettings', undefined).then(settings => {
      if (!active) return;
      if (!settings.url) settings.url = 'https://github.com/';
      setAuth(settings.url.startsWith('git@') ? 'ssh' : settings.hasToken || !settings.hasHelper ? 'token' : 'system');
      if (settings.hasToken) setSavedUrl(settings.url);
      setHost(hosts.find(value => settings.url.startsWith('https://' + value + '/') || settings.url.startsWith('git@' + value + ':')) || '');
      setProxy(Boolean(settings.proxy));
      setData(settings);
    }).catch(reason => { if (active) setError(String(reason.message || reason)); });
    void window.manager('siteConfig', undefined).then(config => {
      if (active) setSite(config.fields?.baseURL || '');
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (error) return <p role="alert" className="error-text">{error}</p>;
  if (!data) return <p role="status">{tr('正在读取仓库…', 'Reading repository…')}</p>;
  function change(patch: Partial<SyncSettings>) {
    if (patch.url !== undefined && patch.url !== data?.url) setToken('');
    setData(current => current && { ...current, ...patch });
    setResult('');
  }
  const prefixFor = (value: string, useSSH: boolean) => useSSH ? 'git@' + value + ':' : 'https://' + value + '/';
  const prefix = host ? prefixFor(host, ssh) : '';
  const viaSSH = host ? ssh : data.url.startsWith('git@');
  const useToken = host === 'github.com' && auth === 'token';
  const saved = savedUrl === data.url;
  const target = { ...data, useToken, token: useToken ? token.trim() : undefined, proxy: !viaSSH && proxy ? data.proxy : '' };
  const canTest = !busy && (!useToken || saved || !!token.trim()) && data.url.length > prefix.length && !!data.branch && (viaSSH || !proxy || !!data.proxy);
  return <form className="panel sync-form" onSubmit={event => {
    event.preventDefault();
    void run(async () => {
      await window.manager('saveSync', target);
      setSavedUrl(useToken ? data.url : '');
      setToken('');
      notify(tr('已保存当前仓库的同步配置', 'Sync settings saved for this repository'));
    });
  }}>
    <h2>{tr('同步源码', 'Source repository')} · {data.local}</h2>
    <p className="muted">{tr('保存会设置当前分支的上游和本仓库的提交身份。网站由托管平台构建部署。', 'Saving sets the upstream for this branch and the author for this repository. Your host builds and deploys the site.')}</p>
    <div className="sync-row" role="group" aria-label={tr('平台', 'Platform')}>
      <span>{tr('平台', 'Platform')}</span>
      <div className="sync-options">{hosts.map((value, i) => <label key={value}>
        <input type="radio" name="platform" checked={host === value} disabled={busy} onChange={() => {
          setHost(value);
          setToken('');
          change({ url: value ? prefixFor(value, ssh) + (host ? data.url.slice(prefix.length) : '') : data.url });
        }} />{names[i] || tr('其他 Git / SSH', 'Other Git / SSH')}
      </label>)}</div>
    </div>
    <div className="sync-row"><span>{tr('站点域名', 'Site URL')}</span><div className="sync-options">
      <span>{site || tr('未设置', 'Not set')}</span>
      <button type="button" disabled={busy} onClick={openBlog}>{tr('博客设置', 'Blog settings')}</button>
    </div></div>
    <label className="sync-row"><span>{host ? tr('仓库名称', 'Repository') : tr('仓库地址', 'Repository URL')}</span>
      <input required disabled={busy} placeholder={host ? 'owner/blog' : 'https://example.com/owner/blog.git'}
        value={data.url.slice(prefix.length)} onChange={e => change({ url: prefix + e.target.value.trim() })} /></label>
    {(['branch', 'name', 'email'] as const).map((field, i) => <label className="sync-row" key={field}>
      <span>{[tr('远端分支', 'Remote branch'), tr('提交用户名', 'Author'), tr('邮箱', 'Email')][i]}</span>
      <input required disabled={busy} type={field === 'email' ? 'email' : 'text'} value={data[field]}
        onChange={e => change({ [field]: e.target.value })} /></label>)}
    {host && <div className="sync-row" role="group" aria-label={tr('认证方式', 'Authentication')}>
      <span>{tr('认证方式', 'Authentication')}</span>
      <div className="sync-options">{(['token', 'system', 'ssh'] as const).map(method => {
        if (method === 'token' && host !== 'github.com') return null;
        return <label key={method}>
          <input type="radio" name="auth" disabled={busy}
            checked={method === 'token' ? useToken : method === 'ssh' ? ssh : !useToken && !ssh}
            onChange={() => {
              setAuth(method);
              setToken('');
              change({ url: prefixFor(host, method === 'ssh') + data.url.slice(prefix.length) });
            }} />{method === 'token' ? tr('GitHub 令牌', 'GitHub token') : method === 'ssh' ? 'SSH' : tr('系统凭据', 'System credentials')}
        </label>;
      })}</div>
    </div>}
    {useToken && <div className="sync-row">
      <label htmlFor="github-token">{tr('个人访问令牌', 'Access token')}</label>
      <div className="auth-guide">
        <input id="github-token" disabled={busy} type="password" autoComplete="new-password" spellCheck={false}
          required={!saved} placeholder={saved ? tr('已加密保存，留空保持不变', 'Encrypted on this device. Leave blank to keep.') : tr('粘贴 GitHub 生成的令牌', 'Paste your GitHub token')}
          value={token} onChange={event => { setToken(event.target.value); setResult(''); }} />
        <div className="sync-options">
          <button type="button" disabled={busy} onClick={() => void run(() => window.manager('openLink',
            'https://github.com/settings/personal-access-tokens/new?name=Hugo%20Manager&contents=write'))}>
            {tr('在 GitHub 创建令牌 ↗', 'Create token on GitHub ↗')}
          </button>
          {saved && <button type="button" disabled={busy} onClick={() => void run(async () => {
            await window.manager('forgetGitHubToken', undefined);
            setSavedUrl(''); setToken(''); setResult('');
            notify(tr('已移除本机保存的令牌', 'Token removed from this device'));
          })}>{tr('移除本机令牌', 'Remove saved token')}</button>}
        </div>
        <small>{tr('只选择当前仓库，将 Contents 设为读写。生成后粘贴到上方，保存时由系统加密。',
          'Select only this repository. Grant read and write access to Contents. Paste the token above. It is encrypted on save.')}</small>
      </div>
    </div>}
    <div className="sync-row"><span>{tr('填写说明', 'How to connect')}</span>
      <div className="auth-guide">
        <small>{host ? tr('仓库名填 alice/blog，分支填实际分支（如 main）。用户名和邮箱用于提交署名。',
          'Enter alice/blog and the actual branch, e.g. main. Name and email identify commits.') :
          tr('填完整 HTTPS 地址或 git@github.com:alice/blog.git。', 'Enter an HTTPS URL or git@github.com:alice/blog.git.')}</small>
        {viaSSH && <small>{tr('将 SSH 公钥添加到平台账户，私钥留在本机。', 'Add your SSH public key to the host. Keep the private key local.')}</small>}
        {!viaSSH && !useToken && host === 'github.com' && <button type="button" className="text-button" disabled={busy}
          onClick={() => { setAuth('token'); setResult(''); }}>{tr('没有 Git 凭据管理器？改用令牌登录', 'No credential manager? Use a token')}</button>}
        {savedUrl && (!useToken || !saved) && <small>{tr('保存新配置会移除此博客原先保存的令牌。', 'Saving will remove the previous token for this blog.')}</small>}
      </div>
    </div>
    {!viaSSH && <>
    <div className="sync-row"><span>{tr('HTTP 代理', 'HTTP proxy')}</span><div className="sync-options">
      {[false, true].map(value => <label key={String(value)}><input type="radio" name="proxy" checked={proxy === value}
        disabled={busy} onChange={() => { setProxy(value); setResult(''); }} />{value ? tr('代理', 'Proxy') : tr('直连', 'Direct')}</label>)}
    </div></div>
    {proxy && <label className="sync-row"><span>{tr('代理地址', 'Proxy URL')}</span>
      <input required disabled={busy} value={data.proxy} placeholder="http://127.0.0.1:7890" onChange={e => change({ proxy: e.target.value.trim() })} /></label>}
    </>}
    <div className="sync-footer">
      <button type="button" disabled={!canTest} onClick={() => void run(async () => {
        setResult('');
        const exists = await window.manager('testSync', target);
        setResult(exists ? tr('已连接，分支可读', 'Connected, branch readable') : tr('已连接，未找到该分支', 'Connected, branch not found'));
      })}>{tr('检测远程连接', 'Test connection')}</button>
      <small role="status">{result}</small>
      <button className="primary" type="submit" disabled={!canTest}>{tr('保存', 'Save')}</button>
    </div>
  </form>;
}
