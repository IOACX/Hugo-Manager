import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Image, Link2, Pencil, Plus, RefreshCw, Search, Trash2, Upload, Users, X } from 'lucide-react';
import type { FriendEntry, FriendList } from '../contracts.ts';
import { coverPreviewSources } from '../writing.ts';
import { useI18n } from './i18n.ts';

export interface FriendDraft {
  name: string;
  url: string;
  desc: string;
  image: string;
  tag: string;
}

const emptyDraft: FriendDraft = { name: '', url: '', desc: '', image: '', tag: '' };

function formatHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url.trim();
  }
}

function FriendAvatar({ name, image, fallbackChar }: { name: string; image: string; fallbackChar: string }) {
  const sources = coverPreviewSources(image, '');
  const [idx, setIdx] = useState(0);
  useEffect(() => { setIdx(0); }, [image]);
  const initial = (name.trim() || fallbackChar).slice(0, 1).toUpperCase();
  const src = sources[idx];
  return (
    <div className="friend-avatar" aria-hidden="true">
      {src ? (
        <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setIdx(v => v + 1)} />
      ) : (
        <span>{initial}</span>
      )}
    </div>
  );
}

export function FriendsPage({
  friends,
  savedFriends,
  error,
  busy,
  hidden,
  pickedAvatar,
  onClearPickedAvatar,
  onReload,
  onChangeDraft,
  onSaveAll,
  onOpenLink,
  onPickAvatarFromGallery,
  onUploadAvatar,
  askConfirm
}: {
  friends: FriendList | undefined;
  savedFriends: FriendList | undefined;
  error: string;
  busy: boolean;
  hidden: boolean;
  pickedAvatar: string;
  onClearPickedAvatar: () => void;
  onReload: () => void;
  onChangeDraft: (next: FriendList) => void;
  onSaveAll: (next: FriendList, successMessage?: string) => Promise<boolean>;
  onOpenLink: (url: string) => void;
  onPickAvatarFromGallery: () => void;
  onUploadAvatar: () => Promise<string | undefined>;
  askConfirm: (text: string, options?: { title?: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }) => Promise<boolean>;
}) {
  const { tr } = useI18n();
  const [editorMode, setEditorMode] = useState<'closed' | 'add' | 'edit'>('closed');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<FriendDraft>(emptyDraft);
  const editorGeneration = useRef(0);
  const [formError, setFormError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!pickedAvatar) return;
    setDraft(current => ({ ...current, image: pickedAvatar }));
    if (editorMode === 'closed') setEditorMode('add');
    onClearPickedAvatar();
  }, [pickedAvatar, editorMode, onClearPickedAvatar]);

  const entries = friends?.entries ?? [];
  const dirty = Boolean(friends && savedFriends && JSON.stringify(friends.entries) !== JSON.stringify(savedFriends.entries));

  const filteredEntries = entries
    .map((entry, position) => ({ entry, position }))
    .filter(({ entry }) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return [entry.name, entry.url, entry.desc, entry.tag ?? ''].join(' ').toLowerCase().includes(q);
    });

  function openAdd() {
    editorGeneration.current++;
    setFormError('');
    setEditingIndex(null);
    setDraft(emptyDraft);
    setEditorMode('add');
  }

  function openEdit(position: number) {
    const item = entries[position];
    if (!item) return;
    editorGeneration.current++;
    setFormError('');
    setEditingIndex(position);
    setDraft({
      name: item.name,
      url: item.url,
      desc: item.desc,
      image: item.image,
      tag: item.tag ?? ''
    });
    setEditorMode('edit');
  }

  function closeEditor() {
    editorGeneration.current++;
    setEditorMode('closed');
    setEditingIndex(null);
    setDraft(emptyDraft);
    setFormError('');
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault();
    if (!friends) return;
    const name = draft.name.trim();
    const url = draft.url.trim();
    if (!name) {
      setFormError(tr('请填写好友站点名称。', 'Please enter a site name.'));
      return;
    }
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
    } catch {
      setFormError(tr('请输入有效的 HTTP 或 HTTPS 网站地址（例如 https://example.com/）。', 'Please enter a valid HTTP or HTTPS URL (e.g. https://example.com/).'));
      return;
    }
    setFormError('');

    const nextEntry: FriendEntry = {
      index: editorMode === 'edit' && editingIndex !== null ? entries[editingIndex]?.index ?? null : null,
      name,
      url,
      desc: draft.desc.trim(),
      image: draft.image.trim(),
      tag: draft.tag.trim()
    };

    const nextEntries = editorMode === 'edit' && editingIndex !== null
      ? entries.map((item, position) => position === editingIndex ? nextEntry : item)
      : [...entries, nextEntry];

    const nextList: FriendList = { ...friends, entries: nextEntries };
    onChangeDraft(nextList);
    const savedOk = await onSaveAll(
      nextList,
      editorMode === 'edit'
        ? tr('已更新友链「' + name + '」并写入 data/friends.yml', 'Updated "' + name + '" in data/friends.yml')
        : tr('已新增友链「' + name + '」并写入 data/friends.yml', 'Added "' + name + '" to data/friends.yml')
    );
    if (savedOk) closeEditor();
  }

  async function moveEntry(position: number, delta: -1 | 1) {
    if (!friends) return;
    const target = position + delta;
    if (target < 0 || target >= entries.length) return;
    const nextEntries = [...entries];
    const [moved] = nextEntries.splice(position, 1);
    nextEntries.splice(target, 0, moved);
    const nextList: FriendList = { ...friends, entries: nextEntries };
    onChangeDraft(nextList);
    await onSaveAll(nextList, tr('已调整友链顺序并保存', 'Reordered links and saved'));
  }

  async function removeEntry(position: number) {
    if (!friends) return;
    const target = entries[position];
    if (!target) return;
    const confirmed = await askConfirm(
      tr('确定从友情链接列表移除「' + (target.name || '此链接') + '」吗？', 'Remove "' + (target.name || 'this link') + '" from your friend links?'),
      { title: tr('移除友情链接？', 'Remove Friend Link?'), confirmLabel: tr('移除链接', 'Remove'), destructive: true }
    );
    if (!confirmed) return;
    const nextList: FriendList = { ...friends, entries: entries.filter((_, idx) => idx !== position) };
    onChangeDraft(nextList);
    if (editingIndex === position) closeEditor();
    await onSaveAll(nextList, tr('已移除友链「' + (target.name || '链接') + '」', 'Removed "' + (target.name || 'link') + '"'));
  }

  return (
    <section className="page friends-page" hidden={hidden} aria-busy={busy}>
      <div className="page-heading">
        <div>
          <div className="panel-title">
            <h1>{tr('友情链接', 'Friend Links')}</h1>
            <span className="status-pill state-neutral">{tr(entries.length + ' 位好友', entries.length + ' links')}</span>
            {dirty && <span className="status-pill state-warning">{tr('有未保存修改', 'Unsaved changes')}</span>}
          </div>
          <p className="muted page-subtitle">
            {tr('直接管理 ', 'Manage ')}<code>data/friends.yml</code>{tr('，保存后在「同步」中勾选推送即可上线。', ' directly. Save and push via "Sync" to update your blog.')}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="text-button" disabled={busy} onClick={onReload}>
            <RefreshCw size={16} aria-hidden="true" />{tr('重新加载', 'Reload')}
          </button>
          {dirty && savedFriends && (
            <button type="button" className="text-button" disabled={busy} onClick={() => onChangeDraft(savedFriends)}>
              {tr('还原修改', 'Revert')}
            </button>
          )}
          {dirty && friends && (
            <button type="button" className="primary" disabled={busy} onClick={() => void onSaveAll(friends)}>
              {tr('保存全部修改', 'Save All')}
            </button>
          )}
          {editorMode === 'closed' && (
            <button type="button" className="primary" disabled={busy || !friends} onClick={openAdd}>
              <Plus size={16} aria-hidden="true" />{tr('新增友链', 'Add Link')}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="panel friends-error-panel">
          <p className="error-text" role="alert">{error}</p>
          <div className="actions">
            <button type="button" disabled={busy} onClick={onReload}>{tr('重新读取 data/friends.yml', 'Reload data/friends.yml')}</button>
          </div>
        </div>
      )}

      {editorMode !== 'closed' && (
        <form className="panel friend-editor-panel" onSubmit={event => void submitForm(event)}>
          <div className="panel-head">
            <div className="panel-title">
              <h2>{editorMode === 'edit' ? tr('编辑友情链接', 'Edit Friend Link') : tr('新增友情链接', 'Add Friend Link')}</h2>
              <span className="status-pill state-neutral">{tr('卡片实时预览', 'Live Card Preview')}</span>
            </div>
            <button type="button" className="icon-button" aria-label={tr('收起表单', 'Close form')} title={tr('收起表单', 'Close form')} onClick={closeEditor}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="friend-editor-layout">
            <div className="friend-editor-fields">
              <div className="field-grid">
                <label>
                  {tr('站点名称（必填）', 'Site Name (Required)')}
                  <input
                    autoFocus
                    required
                    disabled={busy}
                    placeholder={tr('例如：独立博客名称', 'e.g. Example Blog')}
                    value={draft.name}
                    onChange={event => setDraft({ ...draft, name: event.target.value })}
                  />
                </label>
                <label>
                  {tr('网站地址（必填）', 'Site URL (Required)')}
                  <input
                    required
                    type="url"
                    disabled={busy}
                    placeholder="https://example.com/"
                    value={draft.url}
                    onChange={event => setDraft({ ...draft, url: event.target.value })}
                  />
                </label>
                <label>
                  {tr('领域标签（可选）', 'Tag (Optional)')}
                  <input
                    disabled={busy}
                    placeholder={tr('例如：技术、设计、独立博客', 'e.g. Tech, Design, Blog')}
                    value={draft.tag}
                    onChange={event => setDraft({ ...draft, tag: event.target.value })}
                  />
                </label>
                <label>
                  {tr('头像 / 图标地址', 'Avatar / Icon URL')}
                  <div className="friend-avatar-input-row">
                    <input
                      disabled={busy}
                      placeholder={tr('https://.../avatar.png 或 /images/...', 'https://.../avatar.png or /images/...')}
                      value={draft.image}
                      onChange={event => setDraft({ ...draft, image: event.target.value })}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      title={tr('从图库选择图标', 'Choose from Gallery')}
                      aria-label={tr('从图库选择图标', 'Choose from Gallery')}
                      onClick={onPickAvatarFromGallery}
                    >
                      <Image size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      title={tr('从电脑上传图标', 'Upload from Computer')}
                      aria-label={tr('从电脑上传图标', 'Upload from Computer')}
                      onClick={() => {
                        const generation = editorGeneration.current;
                        const previousUrl = draft.image;
                        void onUploadAvatar().then(url => {
                          if (url && editorGeneration.current === generation) {
                            setDraft(current => current.image === previousUrl ? { ...current, image: url } : current);
                          }
                        });
                      }}
                    >
                      <Upload size={16} aria-hidden="true" />
                    </button>
                  </div>
                </label>
                <label className="field-span-2">
                  {tr('一句话简介', 'Short Description')}
                  <input
                    disabled={busy}
                    placeholder={tr('简短介绍好友的站点方向、内容主题或特色', 'Brief summary of this site or blog')}
                    value={draft.desc}
                    onChange={event => setDraft({ ...draft, desc: event.target.value })}
                  />
                </label>
              </div>
              {formError && <p className="error-text" role="alert">{formError}</p>}
            </div>

            <div className="friend-preview-column">
              <span className="field-label muted">{tr('卡片预览', 'Card Preview')}</span>
              <div className="friend-card is-preview">
                <div className="friend-card-main">
                  <FriendAvatar name={draft.name || tr('站点', 'S')} image={draft.image} fallbackChar={tr('友', 'F')} />
                  <div className="friend-card-info">
                    <div className="friend-card-top">
                      <strong>{draft.name.trim() || tr('好友站点名称', 'Friend Site Name')}</strong>
                      {draft.tag.trim() && <span className="friend-tag-pill">{draft.tag.trim()}</span>}
                    </div>
                    <p className="friend-card-desc">
                      {draft.desc.trim() || tr('这里将显示好友站点的简介，建议保持在 1-2 行内。', 'A short 1–2 line site description appears here.')}
                    </p>
                    <span className="friend-card-host">
                      <Link2 size={12} aria-hidden="true" />
                      {formatHost(draft.url) || 'example.com'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="actions panel-footer friend-editor-footer">
            <button type="button" disabled={busy} onClick={closeEditor}>{tr('取消', 'Cancel')}</button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? tr('正在保存…', 'Saving…') : editorMode === 'edit' ? tr('保存修改', 'Save Changes') : tr('添加并保存', 'Add & Save')}
            </button>
          </div>
        </form>
      )}

      {friends && entries.length > 0 && (
        <>
          {entries.length >= 4 && (
            <div className="friends-toolbar">
              <div className="search-input-wrap">
                <Search size={16} className="search-icon" aria-hidden="true" />
                <input
                  type="search"
                  aria-label={tr('筛选友情链接', 'Filter friend links')}
                  placeholder={tr('按站点名称、标签、网址或简介筛选…', 'Filter by name, tag, URL, or description…')}
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                />
              </div>
              <small className="muted">{tr('显示 ' + filteredEntries.length + ' / ' + entries.length + ' 位好友', 'Showing ' + filteredEntries.length + ' / ' + entries.length)}</small>
            </div>
          )}

          {filteredEntries.length === 0 ? (
            <div className="panel friends-empty">
              <p className="muted">{tr('没有找到匹配「' + query + '」的友情链接。', 'No friend links matched "' + query + '".')}</p>
              <button type="button" onClick={() => setQuery('')}>{tr('清除筛选', 'Clear Filter')}</button>
            </div>
          ) : (
            <div className="friends-grid">
              {filteredEntries.map(({ entry, position }) => (
                <article
                  key={entry.index ?? 'new-' + position}
                  className={'friend-card' + (editorMode === 'edit' && editingIndex === position ? ' is-editing' : '')}
                >
                  <div className="friend-card-main">
                    <FriendAvatar name={entry.name} image={entry.image} fallbackChar={tr('友', 'F')} />
                    <div className="friend-card-info">
                      <div className="friend-card-top">
                        <strong title={entry.name}>{entry.name || tr('未命名友链', 'Untitled Link')}</strong>
                        {entry.tag?.trim() && <span className="friend-tag-pill">{entry.tag.trim()}</span>}
                      </div>
                      <p className={entry.desc ? 'friend-card-desc' : 'friend-card-desc muted'}>
                        {entry.desc || tr('暂无站点简介', 'No description')}
                      </p>
                      <button
                        type="button"
                        className="friend-card-host-btn"
                        title={entry.url}
                        onClick={() => onOpenLink(entry.url)}
                      >
                        <ExternalLink size={12} aria-hidden="true" />
                        <span>{formatHost(entry.url)}</span>
                      </button>
                    </div>
                  </div>
                  <div className="friend-card-actions">
                    <div className="friend-order-actions">
                      <button
                        type="button"
                        className="icon-button compact-icon"
                        disabled={busy || position === 0 || Boolean(query.trim())}
                        title={tr('上移', 'Move up')}
                        aria-label={tr('上移 ' + entry.name, 'Move up ' + entry.name)}
                        onClick={() => void moveEntry(position, -1)}
                      >
                        <ArrowUp size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button compact-icon"
                        disabled={busy || position === entries.length - 1 || Boolean(query.trim())}
                        title={tr('下移', 'Move down')}
                        aria-label={tr('下移 ' + entry.name, 'Move down ' + entry.name)}
                        onClick={() => void moveEntry(position, 1)}
                      >
                        <ArrowDown size={15} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="friend-edit-actions">
                      <button
                        type="button"
                        className="text-button compact-text-btn"
                        disabled={busy}
                        onClick={() => openEdit(position)}
                      >
                        <Pencil size={14} aria-hidden="true" />{tr('编辑', 'Edit')}
                      </button>
                      <button
                        type="button"
                        className="icon-button compact-icon danger"
                        disabled={busy}
                        title={tr('移除友链', 'Remove link')}
                        aria-label={tr('移除 ' + entry.name, 'Remove ' + entry.name)}
                        onClick={() => void removeEntry(position)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {friends && entries.length === 0 && !error && editorMode === 'closed' && (
        <div className="panel friends-empty">
          <div className="empty-mark"><Users size={24} aria-hidden="true" /></div>
          <h2>{tr('还没有添加友情链接', 'No Friend Links Yet')}</h2>
          <p className="muted">
            {tr('添加你的博客好友后，会自动写入 ', 'Add friend sites here and they will be saved directly to ')}
            <code>data/friends.yml</code>
            {tr('，供任意支持友链数据的 Hugo 主题读取。', ' for any Hugo theme that reads friend links data.')}
          </p>
          <button type="button" className="primary" disabled={busy} onClick={openAdd}>
            <Plus size={16} aria-hidden="true" />{tr('新增第一个友链', 'Add First Link')}
          </button>
        </div>
      )}
    </section>
  );
}
