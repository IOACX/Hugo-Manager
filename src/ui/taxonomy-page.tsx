import { useMemo, useState } from 'react';
import { Copy, FileText, FolderOpen, Globe, RefreshCw, Search, Tag, Tags } from 'lucide-react';
import type { PostSummary } from '../contracts.ts';
import { formatWebPath, summarizeTaxonomies, type TaxonomyEntry } from '../writing.ts';
import { useI18n } from './i18n.ts';

type TaxonomyKind = 'categories' | 'tags';
type TaxonomySort = 'count' | 'name';

const MISSING_KEY = '__missing__';

export function TaxonomyPage({
  articles,
  activePostId,
  permalinks,
  permalinksLoading,
  permalinksError,
  busy,
  onOpenPost,
  onFilterByTag,
  onRefreshPermalinks,
  onCopyPath
}: {
  articles: PostSummary[];
  activePostId?: string;
  permalinks: Record<string, string>;
  permalinksLoading: boolean;
  permalinksError: string;
  busy: boolean;
  onOpenPost: (item: PostSummary) => void;
  onFilterByTag: (tag: string) => void;
  onRefreshPermalinks: () => void;
  onCopyPath: (path: string) => void;
}) {
  const { tr } = useI18n();
  const [kind, setKind] = useState<TaxonomyKind>('categories');
  const [sortBy, setSortBy] = useState<TaxonomySort>('count');
  const [query, setQuery] = useState('');
  const [selectedByKind, setSelectedByKind] = useState<Record<TaxonomyKind, string>>({
    categories: '',
    tags: ''
  });

  const summary = useMemo(() => summarizeTaxonomies(articles), [articles]);
  const rawEntries = kind === 'categories' ? summary.categories : summary.tags;
  const missingPosts = kind === 'categories' ? summary.uncategorized : summary.untagged;
  const missingLabel = kind === 'categories' ? tr('未分类', 'Uncategorized') : tr('无标签', 'Untagged');

  const filteredEntries = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase();
    const list = keyword
      ? rawEntries.filter(entry => entry.name.toLocaleLowerCase().includes(keyword))
      : rawEntries.slice();
    list.sort((a, b) => sortBy === 'name'
      ? a.name.localeCompare(b.name, 'zh-CN')
      : b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
    return list;
  }, [rawEntries, query, sortBy]);

  const showMissing = useMemo(() => {
    if (!missingPosts.length) return false;
    const keyword = query.trim().toLocaleLowerCase();
    if (!keyword) return true;
    return missingLabel.toLocaleLowerCase().includes(keyword);
  }, [missingPosts.length, missingLabel, query]);

  const preferredKey = selectedByKind[kind];
  const activeKey = useMemo(() => {
    if (preferredKey === MISSING_KEY && showMissing) return MISSING_KEY;
    if (preferredKey && filteredEntries.some(entry => entry.name === preferredKey)) return preferredKey;
    if (filteredEntries.length) return filteredEntries[0].name;
    if (showMissing) return MISSING_KEY;
    return '';
  }, [preferredKey, filteredEntries, showMissing]);

  const activeEntry: TaxonomyEntry<PostSummary> | null = useMemo(() => {
    if (!activeKey) return null;
    if (activeKey === MISSING_KEY) {
      return {
        name: missingLabel,
        count: missingPosts.length,
        draftCount: missingPosts.filter(item => item.fields.draft).length,
        posts: missingPosts
      };
    }
    return filteredEntries.find(entry => entry.name === activeKey) ?? null;
  }, [activeKey, filteredEntries, missingLabel, missingPosts]);

  function selectKey(key: string) {
    setSelectedByKind(current => ({ ...current, [kind]: key }));
  }

  return <section className="page taxonomy-page" aria-busy={busy}>
    <div className="page-heading">
      <div>
        <h1>{tr('分类与标签', 'Categories & Tags')}</h1>
        <p className="muted page-subtitle">
          {tr(
            `共 ${summary.categories.length} 个分类 · ${summary.tags.length} 个标签 · ${articles.length} 篇文章`,
            `${summary.categories.length} categories · ${summary.tags.length} tags · ${articles.length} posts`
          )}
        </p>
      </div>
    </div>

    <div className="page-tools taxonomy-tools">
      <div className="tabs" role="group" aria-label={tr('查看维度', 'Taxonomy type')}>
        <button type="button" aria-pressed={kind === 'categories'} onClick={() => setKind('categories')}>
          <FolderOpen size={15} aria-hidden="true" />
          {tr(`分类 (${summary.categories.length})`, `Categories (${summary.categories.length})`)}
        </button>
        <button type="button" aria-pressed={kind === 'tags'} onClick={() => setKind('tags')}>
          <Tags size={15} aria-hidden="true" />
          {tr(`标签 (${summary.tags.length})`, `Tags (${summary.tags.length})`)}
        </button>
      </div>

      <div className="taxonomy-toolbar-right">
        <div className="search-input-wrap taxonomy-search">
          <Search size={15} className="search-icon" aria-hidden="true" />
          <input
            type="search"
            aria-label={kind === 'categories' ? tr('搜索分类', 'Search categories') : tr('搜索标签', 'Search tags')}
            placeholder={kind === 'categories' ? tr('搜索分类名称…', 'Search categories…') : tr('搜索标签名称…', 'Search tags…')}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </div>
        <div className="tabs" role="group" aria-label={tr('排序方式', 'Sort order')}>
          <button type="button" aria-pressed={sortBy === 'count'} onClick={() => setSortBy('count')}>
            {tr('按文章数', 'By Count')}
          </button>
          <button type="button" aria-pressed={sortBy === 'name'} onClick={() => setSortBy('name')}>
            {tr('按名称', 'By Name')}
          </button>
        </div>
      </div>
    </div>

    <div className="taxonomy-layout">
      <section className="panel taxonomy-list-panel" aria-label={kind === 'categories' ? tr('分类列表', 'Categories list') : tr('标签列表', 'Tags list')}>
        <div className="panel-head">
          <div className="panel-title">
            <h2>{kind === 'categories' ? tr('全部分类', 'All Categories') : tr('全部标签', 'All Tags')}</h2>
            <span className="status-pill state-neutral">{filteredEntries.length}</span>
          </div>
        </div>
        {!filteredEntries.length && !showMissing ? (
          <p className="muted taxonomy-empty">
            {query.trim()
              ? tr('没有匹配的条目。', 'No matching entries.')
              : kind === 'categories'
                ? tr('当前文章还没有设置分类。', 'No categories found in your posts yet.')
                : tr('当前文章还没有设置标签。', 'No tags found in your posts yet.')}
          </p>
        ) : (
          <div className="taxonomy-entry-grid">
            {filteredEntries.map(entry => {
              const selected = activeKey === entry.name;
              return <button
                key={entry.name}
                type="button"
                className={'taxonomy-entry' + (selected ? ' is-active' : '')}
                aria-pressed={selected}
                title={entry.draftCount > 0
                  ? tr(`${entry.name}：共 ${entry.count} 篇（含 ${entry.draftCount} 篇草稿）`,
                    `${entry.name}: ${entry.count} posts (${entry.draftCount} draft)`)
                  : tr(`${entry.name}：共 ${entry.count} 篇`, `${entry.name}: ${entry.count} posts`)}
                onClick={() => selectKey(entry.name)}
              >
                {kind === 'categories'
                  ? <FolderOpen size={14} aria-hidden="true" />
                  : <Tag size={14} aria-hidden="true" />}
                <span className="taxonomy-entry-label">{entry.name} ({entry.count})</span>
              </button>;
            })}
            {showMissing && (
              <button
                type="button"
                className={'taxonomy-entry is-missing' + (activeKey === MISSING_KEY ? ' is-active' : '')}
                aria-pressed={activeKey === MISSING_KEY}
                onClick={() => selectKey(MISSING_KEY)}
              >
                <FileText size={14} aria-hidden="true" />
                <span className="taxonomy-entry-label">{missingLabel} ({missingPosts.length})</span>
              </button>
            )}
          </div>
        )}
      </section>

      <section className="panel taxonomy-posts-panel" aria-label={tr('关联文章', 'Matching posts')}>
        {activeEntry ? <>
          <div className="panel-head">
            <div className="panel-title">
              <h2>{activeEntry.name} ({activeEntry.count})</h2>
              {activeEntry.draftCount > 0 && (
                <span className="status-pill state-warning">
                  {tr(`含 ${activeEntry.draftCount} 篇草稿`, `${activeEntry.draftCount} draft`)}
                </span>
              )}
            </div>
            <div className="actions">
              <button
                type="button"
                className="icon-button compact-icon"
                disabled={permalinksLoading}
                title={tr('刷新网页路径', 'Refresh web paths')}
                aria-label={tr('刷新网页路径', 'Refresh web paths')}
                onClick={onRefreshPermalinks}
              >
                <RefreshCw size={14} aria-hidden="true" />
              </button>
              {kind === 'tags' && activeKey !== MISSING_KEY && (
                <button type="button" className="compact-secondary-btn" disabled={busy} onClick={() => onFilterByTag(activeEntry.name)}>
                  {tr('在文章列表筛选', 'Filter in Posts')}
                </button>
              )}
            </div>
          </div>
          {permalinksError && (
            <small className="error-text" role="status">
              {tr('网页路径获取失败：', 'Failed to resolve web paths: ')}{permalinksError}
            </small>
          )}
          <div className="taxonomy-post-list">
            {activeEntry.posts.map(item => {
              const fullUrl = permalinks[item.id] ?? '';
              const webPath = formatWebPath(fullUrl, item.fields.url);
              return <div
                key={item.id}
                className={'taxonomy-post-row' + (activePostId === item.id ? ' active' : '')}
              >
                <button
                  type="button"
                  disabled={busy}
                  className="taxonomy-post-open"
                  onClick={() => onOpenPost(item)}
                >
                  <strong className="taxonomy-post-title">{item.fields.title || item.id}</strong>
                  {webPath ? (
                    <span className="taxonomy-post-path" title={fullUrl || webPath}>
                      <Globe size={12} aria-hidden="true" />
                      <code>{webPath}</code>
                    </span>
                  ) : permalinksLoading ? (
                    <span className="taxonomy-post-path muted">{tr('正在解析网页路径…', 'Resolving web path…')}</span>
                  ) : null}
                  <span className="post-row-meta">
                    <span>{item.fields.date.slice(0, 10) || tr('无日期', 'No date')}</span>
                    {item.fields.draft && <small className="state-warning">{tr('草稿', 'Draft')}</small>}
                    {item.problem && <small className="state-error">{tr('格式异常', 'Invalid')}</small>}
                    {(kind === 'categories' ? item.fields.tags : item.fields.categories).slice(0, 3).map(meta => (
                      <small key={meta} className="post-row-cat">{kind === 'categories' ? '#' + meta : meta}</small>
                    ))}
                  </span>
                </button>
                {webPath && (
                  <button
                    type="button"
                    className="icon-button compact-icon taxonomy-copy-btn"
                    title={tr('复制网页路径：', 'Copy web path: ') + webPath}
                    aria-label={tr('复制网页路径 ', 'Copy web path ') + webPath}
                    onClick={() => onCopyPath(webPath)}
                  >
                    <Copy size={13} aria-hidden="true" />
                  </button>
                )}
              </div>;
            })}
          </div>
        </> : (
          <p className="muted taxonomy-empty">{tr('请在左侧选择一个分类或标签查看对应文章。', 'Select a category or tag to view its posts.')}</p>
        )}
      </section>
    </div>
  </section>;
}
