import { useMemo, useState } from 'react';
import { Check, FileText, Globe, Link2, Search } from 'lucide-react';
import type { PostSummary } from '../contracts.ts';
import { isArticle } from '../writing.ts';
import { useI18n } from './i18n.ts';

function toSiteHref(permalink: string, item: PostSummary, mode: 'path' | 'relref') {
  if (mode === 'relref') {
    return '{{< relref "' + item.id.replace(/"/g, '') + '" >}}';
  }
  const raw = permalink.trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      return parsed.pathname + parsed.search + parsed.hash;
    } catch {
      if (raw.startsWith('/')) return raw;
    }
  }
  if (item.fields.url?.trim()) return item.fields.url.trim();
  return '{{< relref "' + item.id.replace(/"/g, '') + '" >}}';
}

export function LinkPickerModal({
  posts,
  currentPostId,
  initialText,
  busy,
  resolvePermalink,
  onInsert,
  onClose
}: {
  posts: PostSummary[];
  currentPostId: string;
  initialText: string;
  busy: boolean;
  resolvePermalink: (id: string) => Promise<string>;
  onInsert: (text: string, href: string) => void;
  onClose: () => void;
}) {
  const { tr } = useI18n();
  const [tab, setTab] = useState<'article' | 'external'>('article');
  const [label, setLabel] = useState(initialText);
  const [externalUrl, setExternalUrl] = useState('https://');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'articles' | 'published' | 'all'>('articles');
  const [linkMode, setLinkMode] = useState<'path' | 'relref'>('path');
  const [selectedId, setSelectedId] = useState('');
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState('');

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return posts.filter(item => {
      if (item.problem) return false;
      const article = isArticle(item);
      if (scope === 'articles' && !article) return false;
      if (scope === 'published' && (!article || item.fields.draft)) return false;
      if (!q) return true;
      const haystack = [
        item.fields.title,
        item.fields.description ?? '',
        item.id,
        ...item.fields.categories,
        ...item.fields.tags
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [posts, query, scope]);

  const selectedItem = useMemo(
    () => candidates.find(item => item.id === selectedId),
    [candidates, selectedId]
  );

  async function confirmArticle(target: PostSummary) {
    setError('');
    setResolving(true);
    try {
      let permalink = '';
      if (linkMode === 'path') {
        try {
          permalink = await resolvePermalink(target.id);
        } catch {
          permalink = '';
        }
      }
      const href = toSiteHref(permalink, target, linkMode);
      const display = label.trim() || target.fields.title.trim() || target.id;
      onInsert(display, href);
      onClose();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setResolving(false);
    }
  }

  function submitExternal(event: React.FormEvent) {
    event.preventDefault();
    const href = externalUrl.trim();
    if (!href || href === 'https://' || href === 'http://') {
      setError(tr('请输入有效的目标链接地址。', 'Please enter a valid target URL.'));
      return;
    }
    const display = label.trim() || href;
    onInsert(display, href);
    onClose();
  }

  return (
    <div className="link-picker">
      <div className="link-picker-top">
        <div className="tabs link-picker-tabs" role="group" aria-label={tr('链接类型', 'Link type')}>
          <button type="button" aria-pressed={tab === 'article'} onClick={() => { setTab('article'); setError(''); }}>
            <FileText size={14} aria-hidden="true" />{tr('关联站内文章', 'Internal Post')}
          </button>
          <button type="button" aria-pressed={tab === 'external'} onClick={() => { setTab('external'); setError(''); }}>
            <Globe size={14} aria-hidden="true" />{tr('外部网址', 'External URL')}
          </button>
        </div>
      </div>

      <label>
        {tr('链接显示文字', 'Link Text')}
        <input
          value={label}
          disabled={busy || resolving}
          placeholder={tab === 'article' ? tr('留空时自动使用所选文章标题', 'Defaults to selected post title if blank') : tr('输入链接文字', 'Enter display text')}
          onChange={event => setLabel(event.target.value)}
        />
      </label>

      {tab === 'article' ? (
        <div className="link-picker-articles">
          <div className="link-picker-controls">
            <div className="search-input-wrap">
              <Search size={15} className="search-icon" aria-hidden="true" />
              <input
                type="search"
                data-initial-focus
                value={query}
                disabled={busy || resolving}
                aria-label={tr('搜索关联文章', 'Search posts')}
                placeholder={tr('搜索文章标题、标签、分类、简介或路径…', 'Search title, tags, categories, summary, or path…')}
                onChange={event => setQuery(event.target.value)}
              />
            </div>
            <div className="tabs link-scope-tabs" role="group" aria-label={tr('筛选范围', 'Filter scope')}>
              <button type="button" aria-pressed={scope === 'articles'} onClick={() => setScope('articles')}>{tr('文章', 'Posts')}</button>
              <button type="button" aria-pressed={scope === 'published'} onClick={() => setScope('published')}>{tr('已发布', 'Published')}</button>
              <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>{tr('含页面', 'All')}</button>
            </div>
          </div>

          <div className="link-picker-list" role="listbox" aria-label={tr('可选关联文章', 'Available posts')}>
            {candidates.length === 0 ? (
              <p className="muted link-picker-empty">{tr('没有找到匹配的站内文章或页面。', 'No matching posts or pages found.')}</p>
            ) : (
              candidates.map(item => {
                const isSelected = selectedId === item.id;
                const isCurrent = item.id === currentPostId;
                const article = isArticle(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={busy || resolving}
                    className={'link-picker-row' + (isSelected ? ' selected' : '')}
                    onClick={() => setSelectedId(item.id)}
                    onDoubleClick={() => void confirmArticle(item)}
                  >
                    <div className="link-picker-row-main">
                      <div className="link-picker-row-title">
                        <strong>{item.fields.title || item.id}</strong>
                        {isCurrent && <span className="status-pill state-neutral">{tr('当前', 'Current')}</span>}
                        {!article && <span className="status-pill state-neutral">{tr('页面', 'Page')}</span>}
                        {item.fields.draft && <span className="status-pill state-warning">{tr('草稿', 'Draft')}</span>}
                      </div>
                      <div className="link-picker-row-meta">
                        <span>{item.fields.date ? item.fields.date.slice(0, 10) : tr('无日期', 'No date')}</span>
                        {item.fields.categories[0] && <span className="post-row-cat">{item.fields.categories[0]}</span>}
                        {item.fields.tags.slice(0, 3).map(tag => <span key={tag} className="muted">#{tag}</span>)}
                        <code className="link-picker-row-id">{item.fields.url || item.id}</code>
                      </div>
                    </div>
                    {isSelected && <Check size={16} className="link-picker-check" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>

          <div className="link-picker-options">
            <span className="muted">{tr('链接格式：', 'Format:')}</span>
            <div className="tabs link-mode-tabs" role="group" aria-label={tr('文章链接格式', 'Link format')}>
              <button type="button" aria-pressed={linkMode === 'path'} onClick={() => setLinkMode('path')}>
                {tr('站内路径（推荐）', 'Site Path (Recommended)')}
              </button>
              <button type="button" aria-pressed={linkMode === 'relref'} onClick={() => setLinkMode('relref')}>
                Hugo relref
              </button>
            </div>
          </div>

          {error && <p className="error-text" role="alert">{error}</p>}

          <div className="actions modal-actions">
            <button type="button" disabled={resolving} onClick={onClose}>{tr('取消', 'Cancel')}</button>
            <button
              type="button"
              className="primary"
              disabled={busy || resolving || !selectedItem}
              onClick={() => { if (selectedItem) void confirmArticle(selectedItem); }}
            >
              <Link2 size={15} aria-hidden="true" />
              {resolving ? tr('正在解析文章地址…', 'Resolving URL…') : tr('插入文章链接', 'Insert Post Link')}
            </button>
          </div>
        </div>
      ) : (
        <form className="form-stack" onSubmit={submitExternal}>
          <label>
            {tr('目标网址（URL）', 'Target URL')}
            <input
              autoFocus
              type="url"
              required
              disabled={busy}
              placeholder="https://example.com/"
              value={externalUrl}
              onChange={event => setExternalUrl(event.target.value)}
            />
          </label>
          {error && <p className="error-text" role="alert">{error}</p>}
          <div className="actions modal-actions">
            <button type="button" onClick={onClose}>{tr('取消', 'Cancel')}</button>
            <button type="submit" className="primary" disabled={busy}>
              <Link2 size={15} aria-hidden="true" />{tr('插入外部链接', 'Insert Link')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
