import { useEffect, useId, useRef, useState } from 'react';
import type { API, BlogConfig, BlogFields } from '../contracts.ts';
import { SiteIcon } from './site-icon.tsx';
import { useI18n } from './i18n.ts';

type Mode = 'common' | 'toml' | 'params';

export function BlogSettings({ call, active, busy, run, onSaved, draftRef, hidden = false, confirm }: {
  call: API;
  active: boolean;
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
  onSaved: () => void;
  draftRef: { current: boolean };
  hidden?: boolean;
  confirm?: (message: string, title?: string) => Promise<boolean>;
}) {
  const { tr } = useI18n();
  const labels: Record<Mode, string> = {
    common: tr('常用设置', 'General'),
    toml: 'hugo.toml',
    params: 'config/_default/params.yml'
  };
  const fields = [
    ['baseURL', tr('博客域名或完整网址', 'Base URL')],
    ['title', tr('网站标题', 'Site Title')],
    ['author', tr('作者', 'Author')],
    ['description', tr('网站简介', 'Site Description')],
    ['copyright', tr('网站版权', 'Copyright')]
  ] as const;

  const [icon, setIcon] = useState<string>();
  const [config, setConfig] = useState<BlogConfig>();
  const [mode, setMode] = useState<Mode>('common');
  const [values, setValues] = useState<BlogFields>();
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const savedMode = useRef<Mode>('common');
  const urlHelp = useId();
  const dirty = Boolean(config && (mode === 'common'
    ? icon || JSON.stringify(values ?? null) !== JSON.stringify(config.fields)
    : source !== config[mode]));

  function show(next: BlogConfig, selected: Mode) {
    setIcon(undefined);
    setConfig(next);
    setValues(next.fields ?? undefined);
    setSource(selected === 'common' ? '' : next[selected]);
    setError('');
  }

  useEffect(() => {
    draftRef.current = dirty;
    return () => { draftRef.current = false; };
  }, [dirty, draftRef]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function showError(failure: unknown) {
    setError(String(failure instanceof Error ? failure.message : failure)
      .replace(/^Error invoking remote method '[^']+': Error: /, ''));
  }

  useEffect(() => {
    if (!active || draftRef.current) return;
    let pending = true;
    setLoading(true);
    void call('siteConfig', undefined).then(next => {
      if (pending) show(next, savedMode.current);
    }).catch(failure => {
      if (pending) showError(failure);
    }).finally(() => {
      if (pending) setLoading(false);
    });
    return () => { pending = false; };
  }, [active, call, draftRef]);

  async function confirmDiscard(message: string, title: string) {
    return confirm ? confirm(message, title) : false;
  }

  async function changeMode(next: Mode) {
    if (!config || next === mode) return;
    if (dirty && !await confirmDiscard(
      tr('此处有未保存的设置。是否放弃修改并切换编辑方式？', 'You have unsaved blog settings. Discard changes and switch mode?'),
      tr('切换编辑方式', 'Switch Edit Mode')
    )) return;
    savedMode.current = next;
    setMode(next);
    show(config, next);
  }

  const disabled = busy || loading;
  return <form className="panel settings-card blog-settings" hidden={hidden} onSubmit={event => {
    event.preventDefault();
    if (!config || !dirty) return;
    void run(async () => {
      setError('');
      try {
        const version = config.version;
        const saved = mode === 'common' && values
          ? await call('saveSiteConfig', { mode, version, values,
            iconPng: icon ? Uint8Array.from(atob(icon.split(',')[1]), c => c.charCodeAt(0)) : undefined })
          : mode !== 'common' ? await call('saveSiteConfig', { mode, version, source }) : undefined;
        if (!saved) return;
        show(saved, mode);
        onSaved();
      } catch (failure) {
        showError(failure);
      }
    });
  }}>
    <div className="panel-head">
      <div className="panel-title">
        <h2>{tr('博客设置', 'Blog Settings')}</h2>
        {config && <span className={'status-pill ' + (dirty ? 'state-warning' : 'state-neutral')}>
          {dirty ? tr('有未保存修改', 'Unsaved') : tr('已同步', 'Synced')}
        </span>}
      </div>
      <div className="tabs" role="group" aria-label={tr('编辑方式', 'Edit mode')}>
        {(Object.entries(labels) as [Mode, string][]).map(([id, label]) => (
          <button key={id} type="button" disabled={disabled || !config} aria-pressed={mode === id}
            onClick={() => void changeMode(id)}>{label}</button>
        ))}
      </div>
    </div>
    {loading && <p role="status" className="muted">{tr('正在读取博客设置…', 'Loading blog settings…')}</p>}
    {config && mode === 'common' && values && <>
      <SiteIcon saved={config.icon} pending={icon} change={setIcon} disabled={disabled} />
      <div className="field-grid">
        {fields.map(([key, label]) => <label key={key} className={key === 'copyright' ? 'field-span-2' : undefined}>{label}
          <input disabled={disabled || values[key] === null} value={values[key] ?? ''}
            placeholder={key === 'baseURL' ? 'https://blog.example.com/' : values[key] === null ? tr('请在配置文件中编辑', 'Edit in config file') : undefined}
            aria-describedby={key === 'baseURL' ? urlHelp : undefined}
            onChange={event => setValues({ ...values, [key]: event.target.value })} />
          {key === 'baseURL' && <small id={urlHelp} className="muted field-help">{tr('写入 Hugo 的 baseURL，文章浏览器网址按此生成。', 'Written to Hugo baseURL; used to generate article permalinks.')}</small>}
        </label>)}
      </div>
      {values.reimuCopyright !== null && <label className="config-text-field">{tr('主题页脚版权', 'Footer Copyright HTML')}
        <textarea rows={3} disabled={disabled} value={values.reimuCopyright} spellCheck={false}
          onChange={event => setValues({ ...values, reimuCopyright: event.target.value })} />
      </label>}
    </>}
    {config && mode === 'common' && !values && <p className="error-text" role="alert">{config.issue} {tr('请切换到配置文件修正。', 'Please switch to the config file tab to fix it.')}</p>}
    {config && mode !== 'common' && <label className="config-text-field">{labels[mode]}
      <textarea className="config-source" value={source} disabled={disabled} spellCheck={false} autoCapitalize="off" wrap="off"
        onChange={event => setSource(event.target.value)} />
    </label>}
    {error && <p className="error-text config-error" role="alert">{error}</p>}
    <div className="actions panel-footer">
      {config && <button className="primary" disabled={disabled || !dirty}>{tr('保存博客设置', 'Save Blog Settings')}</button>}
      <button type="button" disabled={disabled} onClick={() => void (async () => {
        if (dirty && !await confirmDiscard(
          tr('放弃未保存的修改并从磁盘重新读取配置文件？', 'Discard unsaved changes and reload config files from disk?'),
          tr('重新读取配置', 'Reload Config')
        )) return;
        await run(async () => {
          try { show(await call('siteConfig', undefined), mode); }
          catch (failure) { showError(failure); }
        });
      })()}>{tr('重新读取', 'Reload')}</button>
    </div>
  </form>;
}
