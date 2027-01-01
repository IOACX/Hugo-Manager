import { localWebP } from './local-webp.ts';
import DOMPurify from 'dompurify';
import { createRoot } from 'react-dom/client';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { redo, redoDepth, selectAll, undo, undoDepth } from '@codemirror/commands';
import { AlertTriangle, BookOpen, Bold, Check, CheckSquare, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleHelp, Code, Copy, Download, Ellipsis, ExternalLink, Eye, FileCode, FileText, FolderOpen, GitBranch, Globe, Heading2, Heading3, Image, Italic, Link2, List, Maximize2, Menu, Minimize2, Monitor, Moon, Palette, PanelLeft, PanelRight, Plus, Quote, Redo2, RefreshCw, Search, Settings, SlidersHorizontal, Sparkles, Strikethrough, Sun, Table, Tag, Tags, Trash2, Undo2, Upload, Users, X, ZoomIn, ZoomOut } from 'lucide-react';
import { EditorView, placeholder, ViewPlugin } from '@codemirror/view';
import type { Actions, API, FriendList, GitCommit, GitFile, GitHistory, GitStatus, HugoVersionInfo, ImageItem, ImageSearch, Post, PostSummary, SpecialPage } from '../contracts.ts';
import { articleMonth, articleSummaryPreview, checkHeadingHierarchy, coverPreviewSources, extractArticleSummary, filterArticles, fixHeadingHierarchy, formatWebPath, isArticle, localPreviewImage, previewMarkupWithHtml } from '../writing.ts';
import { PostTime } from './post-time.tsx';
import { analyzePostSeo, seoAdvice } from '../seo.ts';
import { SyncForm } from './sync-settings.tsx';
import { BlogSettings } from './blog-settings.tsx';
import { FriendsPage } from './friends-page.tsx';
import { TaxonomyPage } from './taxonomy-page.tsx';
import { LinkPickerModal } from './link-picker-modal.tsx';
import { SwitchBlogModal } from './switch-blog-modal.tsx';
import { detectInitialLocale, I18nContext, makeTr, useI18n, type Locale } from './i18n.ts';
import { defaultWritingWorkspace, loadWritingWorkspace, saveWritingWorkspace, validateWritingWorkspace } from './writing-workspace.ts';
import { clearDraftRecovery, hasPostChanges, loadDraftRecovery, saveDraftRecovery, type DraftRecovery } from './draft-recovery.ts';
import {
  AUTOSAVE_DEBOUNCE_MS,
  checkDraftAutoSave,
  isConflictError,
  mergeAutoSavedPost,
  updatePostSummaryList,
  type AutoSaveStatus
} from './draft-autosave.ts';
import { ContextMenu, type MenuAction, type MenuRequest } from './context-menu.tsx';
import guide from '../../docs/Markdown-使用指引.md?raw';
import './design-tokens.css';
import './style.css';


declare global {
  interface Window {
    manager: API;
    managerEvents?: {
      onConfirmClose: (listener: () => void) => () => void;
    };
  }
}
const call = window.manager;
function writingStorage() {
  try { return window.localStorage; } catch { return undefined; }
}

const APP_VERSION = '0.0.1';
type Section = 'posts' | 'pages' | 'taxonomies' | 'friends' | 'images' | 'themes' | 'git' | 'settings';
type ViewMode = 'edit' | 'split' | 'preview';
type Appearance = 'system' | 'light' | 'dark';
type GalleryTarget = 'body' | 'cover' | 'friend-avatar';
const emptyImageSearch: ImageSearch = { search: '', from: '', to: '', sort: 'newest' };
type Preferences = Actions['settings']['out'];
type ThemeData = Actions['themes']['out'];
type UploadInput = File | Actions['chooseImages']['out'][number];
type UploadPurpose = 'body' | 'cover' | 'library' | 'avatar';
type UploadTarget = { purpose: UploadPurpose; root: string; postId?: string; view: EditorView | null; cover?: string };
type UploadJob = { id: number; total: number; finished: number; items: ImageItem[];
  failures: string[]; done?: boolean; unapplied?: boolean };

const uploadPositions = new WeakMap<EditorView, Map<number, number>>();
const trackUploadPositions = ViewPlugin.define(view => {
  const positions = new Map<number, number>();
  uploadPositions.set(view, positions);
  return {
    update(update) {
      if (update.docChanged) for (const [id, position] of positions) positions.set(id, update.changes.mapPos(position, 1));
    },
    destroy() { uploadPositions.delete(view); }
  };
});
const gitFileGroupPatterns = [
  ['posts', /^content\//],
  ['media', /^(?:static|assets)\//],
  ['config', /^(?:hugo\.(?:toml|ya?ml|json)$|config\.(?:toml|ya?ml|json)$|config\/|data\/|i18n\/|archetypes\/)/],
  ['themes', /^(?:themes|layouts)\//]
] as const;

function articleStats(body: string) {
  const cjk = body.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g)?.length ?? 0;
  const latin = body.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g)?.length ?? 0;
  const words = cjk + latin;
  return { words, minutes: words > 0 ? Math.max(1, Math.ceil(words / 350)) : 0 };
}

function Modal({ title, close, children, className, describedBy }: {
  title: string; close: () => void; children: ReactNode; className?: string; describedBy?: string
}) {
  const { tr } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  useEffect(() => {
    const trigger = document.activeElement;
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={ref} className={className} aria-labelledby={label} aria-describedby={describedBy}
    onClick={event => { if (event.target === event.currentTarget) close(); }}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="dialog-head"><h2 id={label}>{title}</h2><button type="button" aria-label={tr('关闭', 'Close')} title={tr('关闭', 'Close')} className="icon-button" onClick={close}><X size={20} aria-hidden="true" /></button></header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}

function PreviewBody({ body, id = '', outline = false }: { body: string; id?: string; outline?: boolean }) {
  const { tr } = useI18n();
  const prefix = 'preview-heading-' + useId();
  const content = useRef<HTMLDivElement>(null);
  const { html, headings } = useMemo(() => {
    const template = document.createElement('template');
    template.innerHTML = DOMPurify.sanitize(previewMarkupWithHtml(body, id), {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['form', 'input', 'button', 'style', 'iframe'],
      FORBID_ATTR: ['style', 'srcset', 'target'],
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|hugo-media):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i
    });
    for (const image of template.content.querySelectorAll('img[src]')) {
      image.setAttribute('src', localPreviewImage(image.getAttribute('src') ?? '', id));
    }
    const headings = outline ? [...template.content.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')]
      .filter(heading => heading.textContent.trim() && !heading.closest('pre, [hidden]')).map((heading, index) => {
        heading.id = prefix + '-' + index;
        heading.tabIndex = -1;
        return { id: heading.id, label: heading.textContent.trim(), level: Number(heading.tagName[1]) };
      }) : [];
    return { html: template.innerHTML, headings };
  }, [body, id, outline, prefix]);
  const firstLevel = Math.min(...headings.map(heading => heading.level));
  return <>
    {headings.length > 0 && <details className="preview-outline" open>
      <summary>{tr('文章目录', 'Table of Contents')}</summary>
      <nav aria-label={tr('文章目录', 'Table of Contents')}>
        <ul>{headings.map(heading => <li key={heading.id} style={{ paddingInlineStart: Math.min(heading.level - firstLevel, 4) + 'em' }}>
          <a href={'#' + encodeURIComponent(heading.id)} onClick={event => {
            event.preventDefault();
            const target = content.current?.querySelector<HTMLElement>('#' + CSS.escape(heading.id));
            target?.scrollIntoView({ block: 'start' });
            target?.focus({ preventScroll: true });
          }}>{heading.label}</a>
        </li>)}</ul>
      </nav>
    </details>}
    <div ref={content} className="markdown-preview" onClick={event => {
    const link = (event.target as HTMLElement).closest('a');
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute('href') ?? '';
    if (/^https?:\/\//i.test(href)) void call('openLink', href).catch(() => {});
    }} dangerouslySetInnerHTML={{ __html: html }} />
  </>;
}

function SeoReport({ post, siteUrl }: { post: Post; siteUrl: string }) {
  const { tr } = useI18n();
  const report = useMemo(() => analyzePostSeo(post.fields, post.body, siteUrl), [post, siteUrl]);
  return <div className="seo-report">
    <div className="seo-score">
      <strong>{report.score}<span> / 100</span></strong>
      <meter min={0} max={100} value={report.score} aria-label={tr('SEO 内容评分', 'SEO content score')} />
    </div>
    <p className="muted">{tr('根据当前草稿的标题、简介和 Markdown 内容计算，仅供编辑参考。', 'Calculated from this draft’s title, description, and Markdown as an editorial checklist.')}</p>
    {report.issues.length ? <ul>{report.issues.map(issue => <li key={issue}>{tr(...seoAdvice(issue))}</li>)}</ul>
      : <p>{tr('已通过本次内容检查。', 'This draft passes the content checks.')}</p>}
    <p className="muted">{tr('识别到 ' + report.internalLinks + ' 条站内链接 · ' + report.imageCount + ' 张 Markdown 图片',
      report.internalLinks + ' recognized internal links · ' + report.imageCount + ' Markdown images')}</p>
  </div>;
}

function fileNameInfo(id: string) {
  const segments = id.split('/');
  const filename = segments.at(-1) ?? '';
  const bundle = filename.toLowerCase() === 'index.md' && segments.length > 2;
  return { bundle, name: bundle ? segments.at(-2)! : filename,
    editable: Boolean(filename && (bundle || !/^(?:index|_index)\.md$/i.test(filename))) };
}

function ResolvedImage({ src, id = '', alt, className, fallback }: {
  src: string; id?: string; alt: string; className?: string; fallback?: ReactNode;
}) {
  const sources = useMemo(() => coverPreviewSources(src, id), [src, id]);
  const [index, setIndex] = useState(0);
  if (!src.trim()) return null;
  const resolved = sources[index];
  if (!resolved) return <>{fallback ?? null}</>;
  return <img src={resolved} alt={alt} className={className} referrerPolicy="no-referrer"
    onError={() => setIndex(value => value + 1)} />;
}

function CoverPreview({ cover, id }: { cover: string; id: string }) {
  const { tr } = useI18n();
  if (!cover.trim()) return null;
  return <div className="cover-preview">
    <ResolvedImage src={cover} id={id} alt={tr('文章封面', 'Post cover')} fallback={<p className="muted" role="status">{tr('无法加载封面图片', 'Unable to load cover image')}</p>} />
  </div>;
}

function ArticleSummaryCard({ post }: { post: Post }) {
  const { tr } = useI18n();
  const summary = useMemo(() => articleSummaryPreview(post.fields.description, post.body, 200), [post.fields.description, post.body]);
  const dateText = post.fields.date ? post.fields.date.slice(0, 10) : tr('未设置日期', 'No date');
  const tagsText = [...post.fields.categories, ...post.fields.tags].slice(0, 4);
  return <div className="summary-card-preview" role="region" aria-label={tr('文章列表卡片预览', 'Post card preview')}>
    <div className="summary-card-body">
      <div className="summary-card-meta">
        <span>{dateText}</span>
        {post.fields.draft && <span className="status-pill state-warning">{tr('草稿', 'Draft')}</span>}
        <span className={'status-pill ' + (summary.source === 'custom' ? 'state-success' : 'state-neutral')}>
          {summary.source === 'custom' ? tr('自定义简介', 'Custom Summary') : tr('正文自动摘录', 'Auto Excerpt')}
        </span>
        {summary.truncated && <span className="status-pill state-warning">{tr('超出 200 字已截断', 'Truncated at 200 chars')}</span>}
      </div>
      <strong className="summary-card-title">{post.fields.title.trim() || tr('未命名文章', 'Untitled Post')}</strong>
      <p className={summary.text ? 'summary-card-text' : 'summary-card-text muted'}>
        {summary.text || tr('填写文章简介或输入正文后，可在这里预览文章列表卡片摘要效果。', 'Add a summary or write content to preview how the post card excerpt will appear.')}
      </p>
      {tagsText.length > 0 && <div className="summary-card-tags">
        {tagsText.map(item => <span key={item} className="status-pill state-neutral">{item}</span>)}
      </div>}
    </div>
    {post.fields.cover.trim() && <div className="summary-card-cover">
      <ResolvedImage key={post.id + ':' + post.fields.cover} src={post.fields.cover} id={post.id} alt={tr('封面缩略图', 'Cover thumbnail')}
        fallback={<span className="muted">{tr('封面无效', 'Invalid cover')}</span>} />
    </div>}
  </div>;
}

function MarkdownEditor({ value, change, locked, view, historyChanged }: {
  value: string; change: (value: string) => void; locked: boolean;
  view: RefObject<EditorView | null>; historyChanged: (canUndo: boolean, canRedo: boolean) => void;
}) {
  const { tr } = useI18n();
  const parent = useRef<HTMLDivElement>(null);
  const changeRef = useRef(change);
  changeRef.current = change;
  useEffect(() => {
    const editor = new EditorView({
      parent: parent.current!,
      doc: value,
      extensions: [basicSetup, markdown(), EditorView.lineWrapping, trackUploadPositions, placeholder(tr('开始写作…', 'Start writing…')),
        EditorView.contentAttributes.of({ 'aria-label': tr('Markdown 正文', 'Markdown Body') }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) changeRef.current(update.state.doc.toString());
          historyChanged(undoDepth(update.state) > 0, redoDepth(update.state) > 0);
        })]
    });
    editor.scrollDOM.tabIndex = 0;
    editor.scrollDOM.setAttribute('role', 'region');
    editor.scrollDOM.setAttribute('aria-label', tr('Markdown 编辑区', 'Markdown Editor'));
    view.current = editor;
    return () => { editor.destroy(); view.current = null; };
  }, []);
  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    const old = editor.state.doc;
    const before = old.toString();
    let start = 0;
    while (start < before.length && start < value.length && before[start] === value[start]) start++;
    let end = 0;
    while (end < before.length - start && end < value.length - start &&
      before[before.length - end - 1] === value[value.length - end - 1]) end++;
    editor.dispatch({ changes: { from: start, to: before.length - end, insert: value.slice(start, value.length - end) },
      selection: { anchor: value.length - end } });
  }, [value]);
  return <div ref={parent} className="markdown-editor" inert={locked} />;
}

function App() {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale());
  const setLocale = (next: Locale) => {
    setLocaleState(next);
    try { localStorage.setItem('ui-language', next); } catch { /* ignore */ }
  };
  useEffect(() => {
    document.documentElement.lang = locale === 'en' ? 'en' : 'zh-Hans';
  }, [locale]);
  const tr = useMemo(() => makeTr(locale), [locale]);
  const i18nValue = useMemo(() => ({ locale, isEn: locale === 'en', setLocale, tr }), [locale, tr]);
  const imageDateFormat = useMemo(() => new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', { dateStyle: 'medium' }), [locale]);
  const navigation = useMemo(() => [
    { id: 'posts', title: tr('文章', 'Posts'), icon: FileText },
    { id: 'pages', title: tr('页面', 'Pages'), icon: BookOpen },
    { id: 'taxonomies', title: tr('分类标签', 'Taxonomies'), icon: Tags },
    { id: 'friends', title: tr('友链', 'Friends'), icon: Users },
    { id: 'images', title: tr('图片', 'Images'), icon: Image },
    { id: 'themes', title: tr('主题', 'Themes'), icon: Palette },
    { id: 'git', title: tr('同步', 'Sync'), icon: GitBranch },
    { id: 'settings', title: tr('设置', 'Settings'), icon: Settings }
  ] as const, [tr]);
  const specialPages: { id: SpecialPage; title: string }[] = useMemo(() => [
    { id: 'about', title: tr('关于', 'About') },
    { id: 'friends', title: tr('友情链接', 'Friends') },
    { id: 'archives', title: tr('归档', 'Archives') }
  ], [tr]);
  const gitFileGroups = useMemo(() => [
    [tr('文章与页面', 'Posts & Pages'), gitFileGroupPatterns[0][1]],
    [tr('图片与静态资源', 'Images & Static Assets'), gitFileGroupPatterns[1][1]],
    [tr('站点设置与数据', 'Site Config & Data'), gitFileGroupPatterns[2][1]],
    [tr('主题与模板', 'Themes & Layouts'), gitFileGroupPatterns[3][1]]
  ] as const, [tr]);
  const gitChangeLabels: Record<GitFile['change'], string> = useMemo(() => ({
    added: tr('新增', 'Added'),
    modified: tr('修改', 'Modified'),
    deleted: tr('删除', 'Deleted'),
    conflict: tr('冲突', 'Conflict')
  }), [tr]);
  const gitReasonLabels: Record<NonNullable<GitFile['reason']>, string> = useMemo(() => ({
    draft: tr('草稿', 'Draft'),
    conflict: tr('请先解决 Git 冲突', 'Resolve Git conflict first'),
    unreadable: tr('文件无法读取或解析', 'File unreadable or invalid'),
    unreferenced: tr('未在非草稿内容中找到引用', 'Unreferenced in non-draft content')
  }), [tr]);

  const [preferences, setPreferences] = useState<Preferences>();
  const [savedPreferences, setSavedPreferences] = useState<Preferences>();
  const [section, setSection] = useState<Section>('posts');
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [postsError, setPostsError] = useState('');
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [lastArticleId, setLastArticleId] = useState('');
  const [post, setPost] = useState<Post | null>(null);
  const [saved, setSaved] = useState<Post | null>(null);
  const [recovery, setRecovery] = useState<DraftRecovery>();
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>({ phase: 'idle' });
  const [autoSaveHoldPostId, setAutoSaveHoldPostId] = useState('');
  const recoveryTimer = useRef<number>(undefined);
  const wroteRecovery = useRef(false);
  const autoSaveTimerRef = useRef<number>(undefined);
  const autoSavePromiseRef = useRef<Promise<boolean> | null>(null);
  const autoSaveGenerationRef = useRef(0);
  const autoSaveErrorRef = useRef<{ root: string; id: string; version: string; message: string; conflict: boolean } | null>(null);
  const autoSaveHoldPostIdRef = useRef('');
  const postRef = useRef<Post | null>(null);
  const savedRef = useRef<Post | null>(null);
  const rootRef = useRef('');
  const recoveryRef = useRef<DraftRecovery | undefined>(undefined);
  const uploadingRef = useRef(false);
  const [fileNameDraft, setFileNameDraft] = useState('');
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [permalink, setPermalink] = useState('');
  const [permalinkLoading, setPermalinkLoading] = useState(false);
  const [permalinkError, setPermalinkError] = useState('');
  const [permalinkRefresh, setPermalinkRefresh] = useState(0);
  const [permalinkMap, setPermalinkMap] = useState<Record<string, string>>({});
  const [permalinksLoading, setPermalinksLoading] = useState(false);
  const [permalinksError, setPermalinksError] = useState('');
  const permalinksRequest = useRef(0);
  const [publishedVersion, setPublishedVersion] = useState('');
  const [categoryText, setCategoryText] = useState('');
  const [tagText, setTagText] = useState('');
  const [categoryDraft, setCategoryDraft] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState('');
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>(() => innerWidth >= 1200 ? 'split' : 'edit');
  const writingRef = useRef<HTMLDivElement>(null);
  const panesRef = useRef<HTMLDivElement>(null);
  const editorBoxRef = useRef<HTMLElement>(null);
  const editorWorkspaceRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState<number>(() => {
    try {
      const value = Number(localStorage.getItem('writing-list-width'));
      return Number.isFinite(value) && value >= 180 && value <= 520 ? value : 276;
    } catch { return 276; }
  });
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const value = Number(localStorage.getItem('writing-split-ratio'));
      return Number.isFinite(value) && value >= 22 && value <= 78 ? value : 50;
    } catch { return 50; }
  });
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    try {
      const value = Number(localStorage.getItem('writing-inspector-width'));
      return Number.isFinite(value) && value >= 240 && value <= 560 ? value : 320;
    } catch { return 320; }
  });
  const [resizingPane, setResizingPane] = useState<'list' | 'split' | 'inspector' | null>(null);
  const [linkPicker, setLinkPicker] = useState<{ initialText: string } | null>(null);
  const [menu, setMenu] = useState<MenuRequest>();
  const [galleryTarget, setGalleryTarget] = useState<GalleryTarget>();
  const galleryHeading = useRef<HTMLHeadingElement>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(100);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    destructive?: boolean;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const confirmDescription = useId();
  const [appearance, setAppearance] = useState<Appearance>(() => {
    try {
      const value = localStorage.getItem('theme');
      return value === 'light' || value === 'dark' ? value : 'system';
    } catch { return 'system'; }
  });
  const [drawer, setDrawer] = useState(false);
  const [compactList, setCompactList] = useState(true);
  const [hideEditorHeader, setHideEditorHeader] = useState(false);
  const [hideWritingArea, setHideWritingArea] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('writing-inspector-open');
      if (stored === 'true' || stored === 'false') return stored === 'true';
    } catch {}
    return innerWidth >= 1320;
  });
  const [focusWriting, setFocusWriting] = useState(false);
  const [hideArticleList, setHideArticleList] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [friends, setFriends] = useState<FriendList>();
  const [savedFriends, setSavedFriends] = useState<FriendList>();
  const [friendsError, setFriendsError] = useState('');
  const [pickedFriendAvatar, setPickedFriendAvatar] = useState('');
  const editor = useRef<EditorView | null>(null);
  const headingCardRef = useRef<HTMLElement | null>(null);
  const clipboardEditor = useRef<EditorView | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const siteConfigDirty = useRef(false);
  const [message, setMessage] = useState({ text: '', error: false });
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; version: string; title: string; draft: boolean; isPage: boolean; unsaved: boolean }>();
  const [themeToDelete, setThemeToDelete] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const deleteDescription = useId();
  const [projectPicker, setProjectPicker] = useState(false);
  const [creation, setCreation] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [convertWebP, setConvertWebP] = useState(() => {
    try { return localStorage.getItem('local-image-webp') === 'true'; } catch { return false; }
  });
  const [uploads, setUploads] = useState<UploadJob[]>([]);
  const uploadId = useRef(0);
  const uploadQueue = useRef<Promise<unknown>>(Promise.resolve());
  const uploadTargets = useRef(new Map<number, UploadTarget>());
  const choosingImages = useRef(false);
  const imagesRequest = useRef(0);
  const [seoOpen, setSeoOpen] = useState(false);
  const [imageFilters, setImageFilters] = useState<ImageSearch>(emptyImageSearch);
  const [appliedImageFilters, setAppliedImageFilters] = useState<ImageSearch>(emptyImageSearch);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [imagesError, setImagesError] = useState('');
  const [theme, setTheme] = useState<ThemeData>();
  const [savedTheme, setSavedTheme] = useState<ThemeData>();
  const [settingsTab, setSettingsTab] = useState<'blog' | 'tools'>('blog');
  const [hugoInfo, setHugoInfo] = useState<HugoVersionInfo>();
  const [hugoChecking, setHugoChecking] = useState(false);
  const [hugoUpgrading, setHugoUpgrading] = useState(false);
  const [summaryCardOpen, setSummaryCardOpen] = useState(false);
  const summaryInputId = useId();
  const [source, setSource] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [git, setGit] = useState<GitStatus>();
  const [syncView, setSyncView] = useState(() => localStorage.getItem('sync-view') === 'history' ? 'history' : 'settings');
  const showHistory = syncView === 'history';
  const [gitHistory, setGitHistory] = useState<GitHistory>();
  const [gitHistoryError, setGitHistoryError] = useState('');
  const [gitDetail, setGitDetail] = useState<{ commit: GitCommit; text: string }>();
  const [selection, setSelection] = useState<string[]>([]);
  const [review, setReview] = useState<{ diff: string; ticket: string }>();
  const [commitMessage, setCommitMessage] = useState('');
  const [filter, setFilter] = useState<'all' | 'draft'>('all');

  const dirty = Boolean(post && saved && hasPostChanges(post, saved));
  const root = preferences?.root ?? '';
  const fileName = fileNameInfo(post?.id ?? '');
  const routeId = saved?.id;
  const savedUrl = saved?.fields.url ?? '';
  const savedDate = saved?.fields.date ?? '';
  const savedDraft = saved?.fields.draft ?? false;
  const projectName = root.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  const uploading = uploads.some(upload => !upload.done);
  postRef.current = post;
  savedRef.current = saved;
  rootRef.current = root;
  recoveryRef.current = recovery;
  uploadingRef.current = uploading;
  autoSaveHoldPostIdRef.current = autoSaveHoldPostId;
  const autoSaveEligibility = checkDraftAutoSave(post, saved, {
    hasRecovery: Boolean(recovery),
    heldPostId: autoSaveHoldPostId
  });
  const activeAutoSaveError = Boolean(
    dirty &&
    autoSaveStatus.phase === 'error' &&
    autoSaveStatus.version === saved?.version
  );

  useEffect(() => {
    if (!saved || saved.fields.draft || !root) return;
    let current = true;
    void call('postPublished', saved.id).then(published => {
      if (current) setPublishedVersion(published ? saved.version : '');
    }).catch(() => {});
    return () => { current = false; };
  }, [root, saved]);

  const writingSection = section === 'posts' || section === 'pages';
  const permalinkSignature = useMemo(
    () => posts.map(item => `${item.id}:${item.fields.url ?? ''}:${item.fields.date}:${item.fields.draft ? 1 : 0}`).join('|'),
    [posts]
  );

  useEffect(() => {
    if (!root || (!writingSection && section !== 'taxonomies')) return;
    if (section !== 'taxonomies' && !routeId) return;
    let active = true;
    const request = ++permalinksRequest.current;
    setPermalinksLoading(true);
    setPermalinksError('');
    void call('postPermalinks', undefined).then(map => {
      if (active && request === permalinksRequest.current) setPermalinkMap(map);
    }).catch(error => {
      if (active && request === permalinksRequest.current) setPermalinksError(errorText(error));
    }).finally(() => {
      if (active && request === permalinksRequest.current) setPermalinksLoading(false);
    });
    return () => { active = false; };
  }, [root, section === 'taxonomies', Boolean(routeId), permalinkSignature, permalinkRefresh]);

  useEffect(() => {
    if (!root || !routeId || !propertiesOpen || !inspectorOpen || focusWriting) return;
    let active = true;
    setPermalink('');
    setPermalinkError('');
    setPermalinkLoading(true);
    void call('postPermalink', routeId).then(url => {
      if (active) setPermalink(url);
    }).catch(error => {
      if (active) setPermalinkError(errorText(error));
    }).finally(() => {
      if (active) setPermalinkLoading(false);
    });
    return () => { active = false; };
  }, [root, routeId, savedUrl, savedDate, savedDraft, propertiesOpen, inspectorOpen, focusWriting, permalinkRefresh]);

  function notify(text: string, error = false) { setMessage({ text, error }); }
  function errorText(error: unknown) {
    return String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': Error: /, '');
  }

  async function run(action: () => Promise<unknown>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    notify('');
    try { await action(); }
    catch (error) { notify(errorText(error), true); }
    finally { busyRef.current = false; setBusy(false); }
  }

  function setHoldPostId(id: string) {
    autoSaveHoldPostIdRef.current = id;
    setAutoSaveHoldPostId(id);
  }

  function clearAutoSaveBlocksOnEdit(id: string) {
    if (autoSaveHoldPostIdRef.current === id) setHoldPostId('');
    const err = autoSaveErrorRef.current;
    if (err && err.id === id && !err.conflict) {
      autoSaveErrorRef.current = null;
      setAutoSaveStatus(current => current.phase === 'error' ? { phase: 'idle' } : current);
    }
  }

  function hasActiveAutoSaveError() {
    const err = autoSaveErrorRef.current;
    const currentPost = postRef.current;
    const currentSaved = savedRef.current;
    return Boolean(
      err &&
      currentPost &&
      currentSaved &&
      hasPostChanges(currentPost, currentSaved) &&
      err.root === rootRef.current &&
      err.id === currentPost.id &&
      err.version === currentSaved.version
    );
  }

  function adopt(value: Post | null, directory = root) {
    window.clearTimeout(recoveryTimer.current);
    window.clearTimeout(autoSaveTimerRef.current);
    autoSaveGenerationRef.current += 1;
    autoSaveErrorRef.current = null;
    setHoldPostId('');
    setAutoSaveStatus({ phase: 'idle' });
    wroteRecovery.current = false;
    if (value && isArticle(value)) setLastArticleId(value.id);
    postRef.current = value;
    savedRef.current = value;
    rootRef.current = directory;
    const nextRecovery = value ? loadDraftRecovery(writingStorage(), directory, value) : undefined;
    recoveryRef.current = nextRecovery;
    setPost(value);
    setSaved(value);
    setRecovery(nextRecovery);
    setRecoveryFailed(false);
    setFileNameDraft(fileNameInfo(value?.id ?? '').name);
    setPublishedVersion('');
    setHistory({ undo: false, redo: false });
    setEditorRevision(revision => revision + 1);
    setCategoryText(value?.fields.categories.join(', ') ?? '');
    setTagText(value?.fields.tags.join(', ') ?? '');
    setCategoryDraft('');
    setTagDraft('');
  }

  function flushRecovery() {
    window.clearTimeout(recoveryTimer.current);
    const currentPost = postRef.current;
    const currentSaved = savedRef.current;
    const currentRoot = rootRef.current;
    const currentRecovery = recoveryRef.current;
    if (!currentPost || !currentRoot) return true;
    const isDirty = Boolean(currentSaved && hasPostChanges(currentPost, currentSaved));
    if (!isDirty) {
      if (wroteRecovery.current && !currentRecovery) {
        clearDraftRecovery(writingStorage(), currentRoot, currentPost.id);
        wroteRecovery.current = false;
      }
      return true;
    }
    if (currentRecovery) return false;
    const stored = saveDraftRecovery(writingStorage(), currentRoot, currentPost);
    wroteRecovery.current ||= stored;
    setRecoveryFailed(!stored);
    return stored;
  }

  async function runAutoSave(options?: { ignoreBusy?: boolean }): Promise<boolean> {
    window.clearTimeout(autoSaveTimerRef.current);
    if (!options?.ignoreBusy && busyRef.current) return false;
    if (autoSavePromiseRef.current) return autoSavePromiseRef.current;

    const snapshot = postRef.current;
    const snapshotSaved = savedRef.current;
    const snapshotRoot = rootRef.current;
    const gen = autoSaveGenerationRef.current;
    const eligibility = checkDraftAutoSave(snapshot, snapshotSaved, {
      hasRecovery: Boolean(recoveryRef.current),
      heldPostId: autoSaveHoldPostIdRef.current
    });
    if (!eligibility.eligible) return eligibility.reason === 'clean';
    if (!snapshot || !snapshotSaved || !snapshotRoot) return false;

    const existingError = autoSaveErrorRef.current;
    if (
      existingError &&
      existingError.root === snapshotRoot &&
      existingError.id === snapshot.id &&
      existingError.version === snapshot.version &&
      existingError.conflict
    ) {
      return false;
    }

    setAutoSaveStatus({ phase: 'saving' });
    const slot: { promise: Promise<boolean> | null } = { promise: null };
    const pendingSave = (async () => {
      try {
        const next = await call('savePost', snapshot);
        if (gen !== autoSaveGenerationRef.current || rootRef.current !== snapshotRoot) return true;
        autoSaveErrorRef.current = null;
        const merged = mergeAutoSavedPost(postRef.current, snapshot, next);
        savedRef.current = next;
        postRef.current = merged;
        setSaved(next);
        setPost(current => mergeAutoSavedPost(current, snapshot, next));
        setPosts(current => updatePostSummaryList(current, next));
        const stillDirty = Boolean(merged && hasPostChanges(merged, next));
        if (!stillDirty) {
          window.clearTimeout(recoveryTimer.current);
          if (!recoveryRef.current) {
            clearDraftRecovery(writingStorage(), snapshotRoot, next.id);
            wroteRecovery.current = false;
          }
          setRecoveryFailed(false);
          setAutoSaveStatus({ phase: 'saved', savedAt: Date.now() });
          return true;
        }
        setAutoSaveStatus({ phase: 'idle' });
        return false;
      } catch (error) {
        if (gen !== autoSaveGenerationRef.current || rootRef.current !== snapshotRoot) return false;
        const text = errorText(error);
        const conflict = isConflictError(text);
        autoSaveErrorRef.current = {
          root: snapshotRoot,
          id: snapshot.id,
          version: snapshot.version,
          message: text,
          conflict
        };
        setAutoSaveStatus({ phase: 'error', message: text, version: snapshot.version, conflict });
        const latest = postRef.current ?? snapshot;
        if (!recoveryRef.current) {
          const stored = saveDraftRecovery(writingStorage(), snapshotRoot, latest);
          wroteRecovery.current ||= stored;
          setRecoveryFailed(!stored);
        }
        return false;
      } finally {
        if (autoSavePromiseRef.current === slot.promise) autoSavePromiseRef.current = null;
      }
    })();
    slot.promise = pendingSave;
    autoSavePromiseRef.current = pendingSave;
    return pendingSave;
  }

  async function flushAutoSave(): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt++) {
      window.clearTimeout(autoSaveTimerRef.current);
      if (autoSavePromiseRef.current) {
        await autoSavePromiseRef.current;
      }
      const currentPost = postRef.current;
      const currentSaved = savedRef.current;
      const eligibility = checkDraftAutoSave(currentPost, currentSaved, {
        hasRecovery: Boolean(recoveryRef.current),
        heldPostId: autoSaveHoldPostIdRef.current
      });
      if (!eligibility.eligible) return eligibility.reason === 'clean';
      if (hasActiveAutoSaveError()) return false;
      const ok = await runAutoSave({ ignoreBusy: true });
      if (ok) return true;
      if (hasActiveAutoSaveError()) return false;
    }
    return Boolean(postRef.current && savedRef.current && !hasPostChanges(postRef.current, savedRef.current));
  }

  async function saveIfDirty() {
    window.clearTimeout(autoSaveTimerRef.current);
    if (autoSavePromiseRef.current) await autoSavePromiseRef.current;
    const currentPost = postRef.current;
    const currentSaved = savedRef.current;
    if (currentPost && currentSaved && hasPostChanges(currentPost, currentSaved)) {
      return save();
    }
    return currentSaved ?? undefined;
  }

  useEffect(() => {
    if (!dirty) {
      window.clearTimeout(autoSaveTimerRef.current);
      flushRecovery();
      return;
    }
    if (!post || !root || recovery) {
      window.clearTimeout(autoSaveTimerRef.current);
      return;
    }
    if (autoSaveEligibility.eligible && !hasActiveAutoSaveError()) {
      window.clearTimeout(recoveryTimer.current);
      if (busy || autoSaveStatus.phase === 'saving') return;
      autoSaveTimerRef.current = window.setTimeout(() => {
        void runAutoSave();
      }, AUTOSAVE_DEBOUNCE_MS);
      return () => window.clearTimeout(autoSaveTimerRef.current);
    }
    window.clearTimeout(autoSaveTimerRef.current);
    recoveryTimer.current = window.setTimeout(flushRecovery, 700);
    return () => window.clearTimeout(recoveryTimer.current);
  }, [dirty, post, saved, root, recovery, busy, autoSaveEligibility.eligible, autoSaveHoldPostId, activeAutoSaveError, autoSaveStatus.phase]);

  async function canLeavePost(title: string, action: string) {
    if (await flushAutoSave()) return true;
    if (hasActiveAutoSaveError()) {
      const errMessage = autoSaveErrorRef.current?.message ?? '';
      return askConfirm(
        tr('草稿自动保存失败（' + errMessage + '）。继续操作会丢弃当前未写入磁盘的改动。',
          'Draft auto-save failed (' + errMessage + '). Continuing will discard changes not written to disk.'),
        { title, confirmLabel: action, destructive: true }
      );
    }
    if (flushRecovery()) return true;
    return askConfirm(recovery
      ? tr('此文件已有待恢复的副本。继续操作会丢弃当前编辑中的改动，保留原有恢复副本。', 'This file already has a pending recovery copy. Continuing will discard current edits while keeping the recovery copy.')
      : tr('无法自动保存恢复副本。继续操作会丢弃当前未保存的改动。', 'Unable to save recovery copy automatically. Continuing will discard unsaved changes.'),
    { title, confirmLabel: action, destructive: true });
  }

  async function resolveRecovery(restore: boolean) {
    if (!recovery || !post || !saved) return;
    if (restore) {
      if ((dirty || recovery.post.version !== saved.version) && !(await askConfirm(
        tr('恢复会用本地副本替换编辑器中的内容。确认后可先检查，再决定是否保存到磁盘。', 'Restoring will replace editor content with the local recovery copy. You can review before saving to disk.'),
        { title: tr('恢复本地草稿？', 'Restore Local Draft?'), confirmLabel: tr('恢复草稿', 'Restore Draft') }))) return;
      const next = { ...saved, body: recovery.post.body, fields: recovery.post.fields };
      wroteRecovery.current = true;
      autoSaveErrorRef.current = null;
      setHoldPostId(saved.id);
      setAutoSaveStatus({ phase: 'idle' });
      postRef.current = next;
      setPost(next);
      setCategoryText(next.fields.categories.join(', '));
      setTagText(next.fields.tags.join(', '));
      setCategoryDraft('');
      setTagDraft('');
      setHideWritingArea(false);
      if (viewMode === 'preview') setViewMode('edit');
      notify(tr('已恢复到编辑器，请检查后保存', 'Restored into editor — review and save'));
    } else {
      if (!(await askConfirm(tr('确定删除此文件的本地恢复副本？', 'Discard the local recovery copy for this file?'), {
        title: tr('丢弃恢复副本？', 'Discard Recovery Copy?'), confirmLabel: tr('丢弃副本', 'Discard'), destructive: true
      }))) return;
      if (!clearDraftRecovery(writingStorage(), root, post.id)) {
        notify(tr('无法删除本地恢复副本', 'Failed to remove local recovery copy'), true);
        return;
      }
      setHoldPostId('');
      notify(tr('已丢弃恢复副本', 'Recovery copy discarded'));
    }
    recoveryRef.current = undefined;
    setRecovery(undefined);
  }

  function askConfirm(text: string, options?: { title?: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }) {
    return new Promise<boolean>(resolve => {
      setConfirmDialog({
        title: options?.title ?? tr('请确认操作', 'Please Confirm'),
        message: text,
        confirmLabel: options?.confirmLabel ?? tr('确定', 'Confirm'),
        cancelLabel: options?.cancelLabel ?? tr('取消', 'Cancel'),
        destructive: options?.destructive,
        resolve
      });
    });
  }

  function closeConfirm(result: boolean) {
    setConfirmDialog(current => {
      current?.resolve(result);
      return null;
    });
  }

  useEffect(() => {
    try { localStorage.setItem('writing-list-width', String(Math.round(listWidth))); } catch {}
  }, [listWidth]);

  useEffect(() => {
    try { localStorage.setItem('writing-split-ratio', String(Math.round(splitRatio))); } catch {}
  }, [splitRatio]);

  useEffect(() => {
    try { localStorage.setItem('writing-inspector-open', String(inspectorOpen)); } catch {}
  }, [inspectorOpen]);

  useEffect(() => {
    try { localStorage.setItem('writing-inspector-width', String(Math.round(inspectorWidth))); } catch {}
  }, [inspectorWidth]);


  useEffect(() => {
    if (section === 'images' && galleryTarget) galleryHeading.current?.focus();
  }, [section, galleryTarget]);

  useEffect(() => {
    if (busy || !clipboardEditor.current) return;
    const target = clipboardEditor.current;
    clipboardEditor.current = null;
    if (editor.current === target) target.focus();
  }, [busy]);

  function startListResize(event: ReactPointerEvent<HTMLDivElement>) {
    const container = writingRef.current;
    if (!container) return;
    event.preventDefault();
    const rect = container.getBoundingClientRect();
    setResizingPane('list');
    const onMove = (moveEvent: PointerEvent) => {
      const maxWidth = Math.min(520, Math.max(240, rect.width - 320));
      const next = Math.min(maxWidth, Math.max(180, moveEvent.clientX - rect.left));
      setListWidth(Math.round(next));
    };
    const onEnd = () => {
      setResizingPane(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function startSplitResize(event: ReactPointerEvent<HTMLDivElement>) {
    const container = panesRef.current;
    if (!container) return;
    event.preventDefault();
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    setResizingPane('split');
    const onMove = (moveEvent: PointerEvent) => {
      const ratio = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setSplitRatio(Math.round(Math.min(78, Math.max(22, ratio))));
    };
    const onEnd = () => {
      setResizingPane(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function startInspectorResize(event: ReactPointerEvent<HTMLDivElement>) {
    const container = editorWorkspaceRef.current;
    if (!container) return;
    event.preventDefault();
    const rect = container.getBoundingClientRect();
    setResizingPane('inspector');
    const onMove = (moveEvent: PointerEvent) => {
      const maxWidth = Math.min(560, Math.max(260, rect.width - 320));
      const next = Math.min(maxWidth, Math.max(240, rect.right - moveEvent.clientX));
      setInspectorWidth(Math.round(next));
    };
    const onEnd = () => {
      setResizingPane(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  async function refreshPosts() {
    setPostsError('');
    try {
      const list = await call('posts', undefined);
      setPosts(list);
      return list;
    } catch (error) { setPostsError(errorText(error)); }
  }

  async function restoreWorkspace(directory: string) {
    const fallback = defaultWritingWorkspace(innerWidth >= 1200);
    const stored = loadWritingWorkspace(writingStorage(), directory, fallback);
    const list = await refreshPosts();
    const state = list ? validateWritingWorkspace(stored, list) : stored;
    let restored: Post | null = null;
    if (list && state.articleId) {
      try { restored = await call('readPost', state.articleId); }
      catch { notify('上次打开的文章无法读取，已返回文章列表。'); }
    }
    setLastArticleId(list ? restored?.id ?? '' : state.articleId);
    adopt(restored, directory);
    setSearch(state.search); setTag(state.tag); setYear(state.year); setMonth(state.month);
    setFilter(state.draftOnly ? 'draft' : 'all');
    setViewMode(state.viewMode);
    setHideArticleList(state.hideArticleList);
    setHideEditorHeader(state.hideEditorHeader);
    setHideWritingArea(state.hideWritingArea);
    setCompactList(!restored);
    setWorkspaceRoot(directory);
  }

  useEffect(() => {
    if (!root || workspaceRoot !== root) return;
    saveWritingWorkspace(writingStorage(), root, { articleId: lastArticleId, search, tag, year, month,
      draftOnly: filter === 'draft', viewMode, hideArticleList, hideEditorHeader, hideWritingArea });
  }, [root, workspaceRoot, lastArticleId, search, tag, year, month, filter, viewMode, hideArticleList, hideEditorHeader, hideWritingArea]);

  useEffect(() => {
    if (!hideWritingArea) editor.current?.requestMeasure();
  }, [hideWritingArea, focusWriting, viewMode]);

  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = appearance === 'system' ? (system.matches ? 'dark' : 'light') : appearance; };
    apply();
    try {
      if (appearance === 'system') localStorage.removeItem('theme');
      else localStorage.setItem('theme', appearance);
    } catch { /* the current window can still change its appearance */ }
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [appearance]);

  useEffect(() => { void run(async () => {
    const settings = await call('settings', undefined);
    setPreferences(settings);
    setSavedPreferences(settings);
    if (settings.startupNotice) notify(settings.startupNotice, true);
    if (settings.root) await restoreWorkspace(settings.root);
  }); }, []);

  useEffect(() => {
    return window.managerEvents?.onConfirmClose(() => {
      void (async () => {
        if (!uploadingRef.current) {
          const flushed = await flushAutoSave();
          if (flushed && !uploadingRef.current && !recoveryRef.current && !hasActiveAutoSaveError()) {
            void call('forceClose', undefined);
            return;
          }
        }
        const err = hasActiveAutoSaveError() ? autoSaveErrorRef.current?.message : '';
        const confirmed = await askConfirm(
          uploadingRef.current ? tr('图片仍在上传队列中，关闭会中断后续上传。', 'Images are still queued. Closing will interrupt the remaining uploads.')
            : err ? tr('草稿自动保存失败（' + err + '），尚未写入磁盘。确定直接关闭 Hugo Manager 吗？', 'Draft auto-save failed (' + err + ') and changes are not written to disk. Close Hugo Manager anyway?')
              : tr('当前有未保存的改动尚未写入磁盘。确定直接关闭 Hugo Manager 吗？', 'You have unsaved changes not written to disk. Close Hugo Manager anyway?'),
          { title: tr('关闭 Hugo Manager？', 'Close Hugo Manager?'), confirmLabel: tr('关闭应用', 'Close App'), cancelLabel: tr('继续编辑', 'Keep Editing'), destructive: true }
        );
        if (confirmed) void call('forceClose', undefined);
      })();
    });
  }, [tr]);

  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => {
      const needsAutoSaveFlush = Boolean(
        autoSavePromiseRef.current ||
        (checkDraftAutoSave(postRef.current, savedRef.current, {
          hasRecovery: Boolean(recoveryRef.current),
          heldPostId: autoSaveHoldPostIdRef.current
        }).eligible && !hasActiveAutoSaveError())
      );
      const recoveryOk = flushRecovery();
      if (!recoveryOk || uploading || needsAutoSaveFlush || hasActiveAutoSaveError()) {
        event.preventDefault();
        event.returnValue = false;
      }
    };
    const saveShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 's' && post) {
        event.preventDefault();
        if (dirty) void run(save);
      }
    };
    window.addEventListener('beforeunload', before);
    window.addEventListener('keydown', saveShortcut);
    return () => { window.removeEventListener('beforeunload', before); window.removeEventListener('keydown', saveShortcut); };
  }, [post, dirty, root, recovery, uploading, autoSaveStatus, autoSaveHoldPostId]);

  async function openProject(recent?: string) {
    if (siteConfigDirty.current && !(await askConfirm(
      tr('博客设置有未保存的修改，切换博客将丢弃这些修改。是否继续？', 'Blog settings have unsaved changes that will be discarded when switching blogs. Continue?'),
      { title: tr('放弃未保存的博客设置？', 'Discard Unsaved Blog Settings?'), confirmLabel: tr('继续切换', 'Switch Anyway'), destructive: true }
    ))) return;
    if (!(await canLeavePost(tr('切换博客？', 'Switch Blog?'), tr('继续切换', 'Switch')))) return;
    const next = await call('openProject', recent);
    if (!next) return;
    setProjectPicker(false);
    if (next !== root) {
      setWorkspaceRoot('');
      adopt(null);
      setPosts([]);
      setPermalinkMap({});
      setPermalinksError('');
      setHideArticleList(false);
      setGitHistory(undefined);
      setGitHistoryError('');
      setGitDetail(undefined);
      setTheme(undefined);
      setSavedTheme(undefined);
      setImages([]);
      setImagesError('');
      setGalleryTarget(undefined);
      setHideEditorHeader(false);
      setHideWritingArea(false);
      setFocusWriting(false);
      setCompactList(true);
      setFriends(undefined);
      setSavedFriends(undefined);
      setFriendsError('');
      setPickedFriendAvatar('');
    }
    if (recent === undefined) {
      const needsFix = await call('checkBuildDrafts', undefined).catch(() => false);
      if (needsFix) {
        const fix = await askConfirm(
          tr('应用的本地预览仍会显示草稿。将 hugo.toml 中的 buildDrafts 设为 false 后，正式构建会自动跳过已跟踪的草稿。', 'Local preview still shows drafts. Setting buildDrafts = false in hugo.toml ensures production builds exclude drafts.'),
          { title: tr('正式构建排除草稿？', 'Exclude Drafts from Production Builds?'), confirmLabel: tr('应用设置', 'Apply'), cancelLabel: tr('暂不修改', 'Not Now') }
        );
        if (fix) await call('fixBuildDrafts', undefined);
      }
    }
    const latestSettings = await call('settings', undefined);
    setPreferences(latestSettings);
    setSavedPreferences(latestSettings);
    setSection('posts');
    if (next !== root) await restoreWorkspace(next);
    else await refreshPosts();
  }

  async function removeProject(target: string) {
    const name = target.split(/[\\/]/).filter(Boolean).at(-1) || target;
    const isActive = Boolean(root && target.toLowerCase() === root.toLowerCase());
    if (isActive && siteConfigDirty.current && !(await askConfirm(
      tr('博客设置有未保存的修改，移除当前博客关联将丢弃这些修改。是否继续？', 'Blog settings have unsaved changes that will be discarded if you unlink the active blog. Continue?'),
      { title: tr('放弃未保存的博客设置？', 'Discard Unsaved Blog Settings?'), confirmLabel: tr('继续移除', 'Unlink Anyway'), destructive: true }
    ))) return;
    if (isActive && !(await canLeavePost(tr('移除当前博客关联？', 'Unlink Active Blog?'), tr('继续移除', 'Unlink')))) return;
    if (!(await askConfirm(
      tr('确定从 Hugo Manager 移除博客「' + name + '」的关联记录吗？仅移除软件内的关联，不会删除你电脑上的博客文件夹。', 'Unlink "' + name + '" from Hugo Manager? Only the app record is removed — your local folder will NOT be deleted.'),
      { title: tr('移除博客关联？', 'Unlink Blog?'), confirmLabel: tr('移除关联', 'Unlink'), destructive: true }
    ))) return;
    await call('removeRecentProject', target);
    const latestSettings = await call('settings', undefined);
    setPreferences(latestSettings);
    setSavedPreferences(latestSettings);
    if (isActive) {
      setWorkspaceRoot('');
      adopt(null, '');
      setPosts([]);
      setPermalinkMap({});
      setPermalinksError('');
      setGitHistory(undefined);
      setGitHistoryError('');
      setGitDetail(undefined);
      setTheme(undefined);
      setSavedTheme(undefined);
      setImages([]);
      setImagesError('');
      setGalleryTarget(undefined);
      setFriends(undefined);
      setSavedFriends(undefined);
      setFriendsError('');
      setPickedFriendAvatar('');
      setFocusWriting(false);
      setCompactList(true);
      if (!latestSettings.recentProjects.length) setProjectPicker(false);
    }
    notify(tr('已移除博客关联「' + name + '」（本地文件夹未受影响）', 'Unlinked "' + name + '" (local folder untouched)'));
  }

  async function openPost(item: PostSummary) {
    if (post?.id === item.id) { setCompactList(false); return true; }
    if (!(await canLeavePost(tr('切换文章？', 'Switch Post?'), tr('切换文章', 'Switch')))) return false;
    if (item.problem) throw new Error(item.problem);
    adopt(await call('readPost', item.id));
    setCompactList(false);
    return true;
  }

  async function save() {
    window.clearTimeout(autoSaveTimerRef.current);
    if (autoSavePromiseRef.current) await autoSavePromiseRef.current;
    const currentPost = postRef.current;
    const currentSaved = savedRef.current;
    if (!currentPost) return;
    if (currentSaved && !hasPostChanges(currentPost, currentSaved)) {
      window.clearTimeout(recoveryTimer.current);
      if (!recoveryRef.current) clearDraftRecovery(writingStorage(), rootRef.current, currentPost.id);
      wroteRecovery.current = false;
      autoSaveErrorRef.current = null;
      setHoldPostId('');
      setRecoveryFailed(false);
      notify(currentSaved.fields.draft ? tr('草稿已保存', 'Draft saved') : tr('文章已保存', 'Post saved'));
      return currentSaved;
    }
    const next = await call('savePost', currentPost);
    window.clearTimeout(recoveryTimer.current);
    if (!recoveryRef.current) clearDraftRecovery(writingStorage(), rootRef.current, currentPost.id);
    wroteRecovery.current = false;
    autoSaveErrorRef.current = null;
    setHoldPostId('');
    setAutoSaveStatus({ phase: 'idle' });
    setRecoveryFailed(false);
    postRef.current = next;
    savedRef.current = next;
    setPost(next);
    setSaved(next);
    await refreshPosts();
    notify(next.fields.draft ? tr('草稿已保存', 'Draft saved') : tr('文章已保存', 'Post saved'));
    return next;
  }

  function changeField<K extends keyof Post['fields']>(key: K, value: Post['fields'][K]) {
    if (postRef.current) clearAutoSaveBlocksOnEdit(postRef.current.id);
    setPost(current => current && ({ ...current, fields: { ...current.fields, [key]: value } }));
  }

  function updateTaxonomy(key: 'categories' | 'tags', values: string[]) {
    const unique = [...new Set(values.map(item => item.trim()).filter(Boolean))];
    changeField(key, unique);
    if (key === 'categories') setCategoryText(unique.join(', '));
    else setTagText(unique.join(', '));
  }

  function addTaxonomy(key: 'categories' | 'tags', raw: string) {
    if (!post) return;
    const incoming = raw.split(/[,，]/).map(item => item.trim()).filter(Boolean);
    if (!incoming.length) return;
    updateTaxonomy(key, [...post.fields[key], ...incoming]);
    if (key === 'categories') setCategoryDraft('');
    else setTagDraft('');
  }

  function removeTaxonomy(key: 'categories' | 'tags', target: string) {
    if (!post) return;
    updateTaxonomy(key, post.fields[key].filter(item => item !== target));
  }


  async function loadImages(filters = appliedImageFilters) {
    const request = ++imagesRequest.current;
    setImagesError('');
    setAppliedImageFilters(filters);
    setLightboxIndex(null);
    try {
      const result = await call('images', filters);
      if (request === imagesRequest.current) setImages(result);
    } catch (error) {
      if (request !== imagesRequest.current) return;
      setImagesError(errorText(error));
      setImages([]);
    }
  }

  async function loadGitHistory(more = false) {
    const offset = more ? gitHistory?.nextOffset : 0;
    if (offset == null) return;
    setGitHistoryError('');
    try {
      const next = await call('gitHistory', { head: more ? gitHistory?.head ?? '' : '', offset });
      setGitHistory(previous => more && previous ? { ...next, branch: previous.branch,
        commits: [...previous.commits, ...next.commits] } : next);
    } catch (error) {
      if (!more) setGitHistory(undefined);
      setGitHistoryError(errorText(error));
    }
  }

  async function loadFriends() {
    setFriendsError('');
    try {
      const next = await call('getFriends', undefined);
      setFriends(next);
      setSavedFriends(next);
      return next;
    } catch (error) {
      setFriendsError(errorText(error));
    }
  }

  async function saveFriendsList(next: FriendList, successMessage = '友情链接已保存，可在发布时勾选 data/friends.yml') {
    let ok = false;
    await run(async () => {
      const savedList = await call('saveFriends', next);
      setFriends(savedList);
      setSavedFriends(savedList);
      notify(successMessage);
      ok = true;
    });
    return ok;
  }

  async function uploadFriendAvatar() {
    return (await chooseAndUpload('avatar'))[0]?.url;
  }

  async function loadThemes() {
    const next = await call('themes', undefined);
    setTheme(next);
    setSavedTheme(next);
    return next;
  }

  async function saveAppSettings() {
    if (!preferences) return;
    await call('saveSettings', {
      hugo: preferences.hugo, git: preferences.git
    });
    const latest = await call('settings', undefined);
    setPreferences(latest);
    setSavedPreferences(latest);
    notify(tr('设置已保存', 'Settings saved'));
  }

  async function navigate(next: Section) {
    setDrawer(false);
    setGalleryTarget(undefined);
    setCompactList(!post || (next === 'posts') !== isArticle(post));
    setSection(next);
    if (next === 'friends' && root) await loadFriends();
    if (next === 'images' && root) {
      setImages([]);
      await loadImages();
    }
    if (next === 'git' && root && showHistory) await loadGitHistory();
    if (next === 'themes' && root) await loadThemes();
  }

  function imageText(item: ImageItem) {
    return '![' + item.name.replace(/[[\]\\\r\n]/g, '') + '](<' + item.url.replace(/[<>\r\n]/g, char => encodeURIComponent(char)) + '>)';
  }

  function insertImages(items: ImageItem[], asCover = false) {
    if (!post || !items.length) return;
    if (asCover) changeField('cover', items[0].url);
    else {
      editMarkdown(items.map(imageText).join('\n\n'), '', false);
      setHideWritingArea(false);
      if (viewMode === 'preview') setViewMode('edit');
    }
  }

  function showMenu(event: ReactMouseEvent<HTMLElement> | ReactKeyboardEvent<HTMLElement>,
    label: string, groups: MenuAction[][], anchor = false) {
    if (busyRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget;
    const bounds = trigger.getBoundingClientRect();
    const cursor = !anchor && 'clientX' in event && (event.clientX || event.clientY);
    const focus = document.activeElement;
    setMenu({
      x: cursor ? event.clientX : bounds.left,
      y: cursor ? event.clientY : anchor ? bounds.bottom + 4 : bounds.top + Math.min(28, bounds.height),
      trigger: focus instanceof HTMLElement && trigger.contains(focus) ? focus :
        trigger.querySelector<HTMLElement>('.cm-content, button') ?? trigger,
      label, groups
    });
  }

  function menuKey(event: ReactKeyboardEvent<HTMLElement>, label: string, groups: () => MenuAction[][]) {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) showMenu(event, label, groups());
  }

  function copyText(text: string, success?: string) {
    return run(async () => {
      await navigator.clipboard.writeText(text);
      if (success) notify(success);
    });
  }

  function openLinkPicker() {
    const current = editor.current;
    let initialText = '';
    if (current) {
      const { from, to } = current.state.selection.main;
      if (to > from) initialText = current.state.sliceDoc(from, to).replace(/\r?\n/g, ' ').trim();
    }
    setLinkPicker({ initialText });
  }

  function insertLinkMarkdown(text: string, href: string) {
    const safeText = text.replace(/[\[\]\r\n]/g, ' ').trim() || href;
    const safeHref = href.trim();
    const snippet = '[' + safeText + '](' + safeHref + ')';
    const current = editor.current;
    if (!current) return;
    const { from, to } = current.state.selection.main;
    current.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor: from + snippet.length },
      userEvent: 'input.format',
      scrollIntoView: true
    });
    current.focus();
  }

  function promptDeleteItem(item: PostSummary) {
    const isPage = !isArticle(item);
    if (post?.id === item.id) {
      setDeleteError('');
      setDeleteTarget({
        id: post.id,
        version: post.version,
        title: post.fields.title || post.id,
        draft: post.fields.draft,
        isPage,
        unsaved: dirty || Boolean(recovery)
      });
      return;
    }
    void run(async () => {
      const loaded = await call('readPost', item.id);
      setDeleteError('');
      setDeleteTarget({
        id: loaded.id,
        version: loaded.version,
        title: loaded.fields.title || loaded.id,
        draft: loaded.fields.draft,
        isPage,
        unsaved: false
      });
    });
  }

  function articleMenu(item: PostSummary): MenuAction[][] {
    const isPage = !isArticle(item);
    return [
      [{ label: tr('打开编辑', 'Open in Editor'), disabled: Boolean(item.problem), run: () => void run(() => openPost(item)) }],
      [
        { label: isPage ? tr('复制页面标题', 'Copy Page Title') : tr('复制文章标题', 'Copy Post Title'), run: () => void copyText(item.fields.title || item.id, tr('已复制标题', 'Title copied')) },
        { label: tr('复制文件路径', 'Copy File Path'), run: () => void copyText('content/' + item.id, tr('已复制文件路径', 'File path copied')) },
        { label: tr('复制浏览器网址', 'Copy Permalink'), disabled: Boolean(item.problem), run: () => void run(async () => {
          const url = await call('postPermalink', item.id);
          if (!url) throw new Error(tr('Hugo 尚未为此文件生成网址。', 'Hugo has not generated a URL for this file yet.'));
          await navigator.clipboard.writeText(url);
          notify(tr('已复制浏览器网址', 'Permalink copied'));
        }) }
      ],
      [{
        label: isPage ? tr('删除页面', 'Delete Page') : item.fields.draft ? tr('删除草稿', 'Delete Draft') : tr('删除文章', 'Delete Post'),
        danger: true,
        disabled: Boolean(item.problem),
        run: () => promptDeleteItem(item)
      }]
    ];
  }

  async function browseGallery(target: GalleryTarget) {
    setGalleryTarget(target);
    setSection('images');
    setImages([]);
    await loadImages();
  }

  function returnToWriting(focusBody = galleryTarget === 'body') {
    if (galleryTarget === 'friend-avatar') {
      setGalleryTarget(undefined);
      setSection('friends');
      return;
    }
    if (!post) return;
    setGalleryTarget(undefined);
    setSection(isArticle(post) ? 'posts' : 'pages');
    setCompactList(false);
    requestAnimationFrame(() => {
      if (!focusBody && viewMode === 'preview') {
        editorBoxRef.current?.querySelector<HTMLElement>('.preview-pane')?.focus();
      } else if (!focusBody) {
        editorBoxRef.current?.querySelector<HTMLInputElement>('.article-title')?.focus();
      } else editor.current?.focus();
    });
  }

  function useGalleryImage(item: ImageItem, asCover = false) {
    if (galleryTarget === 'friend-avatar') {
      setPickedFriendAvatar(item.url);
      setLightboxIndex(null);
      setGalleryTarget(undefined);
      setSection('friends');
      notify(tr('已选为友链头像', 'Selected as friend avatar'));
      return;
    }
    if (!post) return;
    insertImages([item], asCover);
    setLightboxIndex(null);
    returnToWriting(!asCover);
    notify(asCover ? tr('已设为封面', 'Set as cover') : tr('已插入正文', 'Inserted into body'));
  }

  function uploadMenu(asCover: boolean): MenuAction[][] {
    return [[
      { label: tr('从图库选择…', 'Choose from Gallery…'), run: () => void run(() => browseGallery(asCover ? 'cover' : 'body')) },
      { label: tr('从电脑选择…', 'Upload from Computer…'), run: () => void chooseAndUpload(asCover ? 'cover' : 'body') }
    ]];
  }

  function editorMenu(): MenuAction[][] {
    const current = editor.current;
    if (!current) return [];
    const ranges = current.state.selection.ranges.filter(range => !range.empty);
    const selected = ranges.map(({ from, to }) => current.state.sliceDoc(from, to)).join('\n');
    const clipboard = (action: () => Promise<void>) => {
      clipboardEditor.current = current;
      void run(action);
    };
    return [
      [
        { label: tr('撤销', 'Undo'), shortcut: 'Ctrl+Z', disabled: !history.undo, run: () => { undo(current); } },
        { label: tr('重做', 'Redo'), shortcut: 'Ctrl+Y', disabled: !history.redo, run: () => { redo(current); } }
      ],
      [
        { label: tr('剪切', 'Cut'), shortcut: 'Ctrl+X', disabled: !selected, run: () => clipboard(async () => {
          await navigator.clipboard.writeText(selected);
          current.dispatch({ ...current.state.replaceSelection(''), userEvent: 'delete.cut', scrollIntoView: true });
        }) },
        { label: tr('复制', 'Copy'), shortcut: 'Ctrl+C', disabled: !selected, run: () => clipboard(() => navigator.clipboard.writeText(selected)) },
        { label: tr('粘贴', 'Paste'), shortcut: 'Ctrl+V', run: () => clipboard(async () => {
          const text = await navigator.clipboard.readText();
          if (text) current.dispatch({ ...current.state.replaceSelection(text), userEvent: 'input.paste', scrollIntoView: true });
        }) },
        { label: tr('全选', 'Select All'), shortcut: 'Ctrl+A', run: () => { selectAll(current); } }
      ],
      [
        { label: tr('从图库插入图片…', 'Insert Image from Gallery…'), run: () => void run(() => browseGallery('body')) },
        { label: tr('插入链接 / 关联文章…', 'Insert Link / Related Post…'), run: () => openLinkPicker() }
      ]
    ];
  }

  function previewImage(index: number) {
    setLightboxIndex(index);
    setLightboxZoom(100);
  }

  function galleryMenu(item: ImageItem, index: number): MenuAction[][] {
    return [
      [{ label: tr('放大预览', 'Zoom Preview'), run: () => previewImage(index) }],
      [
        ...(post ? [
          { label: tr('插入正文', 'Insert into Body'), run: () => useGalleryImage(item) },
          { label: tr('设为封面', 'Set as Cover'), run: () => useGalleryImage(item, true) }
        ] : []),
        { label: tr('复制图片地址', 'Copy Image URL'), run: () => void copyText(item.url, tr('已复制图片地址', 'Image URL copied')) },
        { label: tr('复制 Markdown', 'Copy Markdown'), run: () => void copyText(imageText(item), tr('已复制图片 Markdown', 'Image Markdown copied')) }
      ],
      [
        { label: tr('删除图片', 'Delete Image'), danger: true, run: () => void run(async () => {
          if (post && (post.body.includes(item.url) || post.fields.cover === item.url)) {
            throw new Error(tr('当前文章仍引用此图片。', 'This image is still referenced by the active post.'));
          }
          const confirmed = await askConfirm(
            tr('确定删除本地图片「' + item.name + '」吗？图片将移入系统回收站。', 'Delete local image "' + item.name + '"? It will be moved to the system Recycle Bin.'),
            {
              title: tr('删除图片？', 'Delete Image?'),
              confirmLabel: tr('确认删除', 'Delete'),
              destructive: true
            }
          );
          if (!confirmed) return;
          if (await call('deleteImage', item)) {
            await loadImages();
            notify(tr('已删除图片', 'Image deleted'));
          }
        }) }
      ]
    ];
  }

  function themeMenu(name: string, active: boolean): MenuAction[][] {
    return [
      [
        { label: tr('预览文章', 'Preview Post'), run: () => void run(() => previewTheme(name, true)) },
        { label: tr('预览首页', 'Preview Home'), run: () => void run(() => previewTheme(name, false)) }
      ],
      active ? [] : [{ label: tr('删除主题', 'Delete Theme'), danger: true, run: () => {
        setDeleteError('');
        setThemeToDelete(name);
      } }]
    ];
  }

  function uploadTarget(purpose: UploadPurpose): UploadTarget {
    return { purpose, root, postId: post?.id, view: editor.current, cover: post?.fields.cover };
  }

  function enqueueUploads(files: UploadInput[], target: UploadTarget) {
    if (!files.length) return Promise.resolve([]);
    const id = ++uploadId.current;
    uploadTargets.current.set(id, target);
    if (target.purpose === 'body' && target.view) {
      uploadPositions.get(target.view)?.set(id, target.view.state.selection.main.to);
    }
    const job: UploadJob = { id, total: files.length, finished: 0, items: [], failures: [] };
    setUploads(current => [...current.filter(item => !item.done || uploadTargets.current.has(item.id)),
      ...current.filter(item => item.done && !uploadTargets.current.has(item.id)).slice(-2), job]);
    const pending = uploadQueue.current.then(async () => {
      const items: ImageItem[] = [];
      const failures: string[] = [];
      for (const file of files) {
        const name = file.name || 'image.png';
        try {
          if (file instanceof File && file.size > 32 * 1024 * 1024) {
            throw new Error(tr('单张图片的上限为 32 MiB。', 'Each image must be 32 MiB or smaller.'));
          }
          const convert = convertWebP;
          let source: { bytes: Uint8Array } | { selectionId: string };
          if (file instanceof File || convert) {
            const bytes = file instanceof File ? new Uint8Array(await file.arrayBuffer())
              : await call('readSelectedImage', file.selectionId);
            source = { bytes: convert ? await localWebP(bytes,
              tr('WebP 转换失败，请取消勾选后重试。', 'WebP conversion failed. Uncheck the option and retry.')) : bytes };
          } else {
            source = { selectionId: file.selectionId };
          }
          items.push(await call('addImage', { ...source, root: target.root }));
        } catch (error) {
          failures.push(name + ': ' + errorText(error));
        }
        setUploads(current => current.map(item => item.id === id ?
          { ...item, finished: items.length + failures.length, items: [...items], failures: [...failures] } : item));
      }
      setUploads(current => current.map(item => item.id === id ? { ...item, done: true } : item));
      return items;
    });
    uploadQueue.current = pending.catch(() => {});
    return pending;
  }

  async function chooseAndUpload(purpose: UploadPurpose) {
    if (choosingImages.current || busyRef.current) return [];
    const target = uploadTarget(purpose);
    choosingImages.current = true;
    try {
      const files = await call('chooseImages', { single: purpose === 'cover' || purpose === 'avatar' });
      return enqueueUploads(files, target);
    } catch (error) {
      notify(errorText(error), true);
      return [];
    } finally { choosingImages.current = false; }
  }

  useEffect(() => {
    if (busy || busyRef.current) return;
    let refreshGallery = false;
    const unapplied = new Set<number>();
    for (const job of uploads) {
      const target = uploadTargets.current.get(job.id);
      if (!job.done || !target) continue;
      uploadTargets.current.delete(job.id);
      const positions = target.view && uploadPositions.get(target.view);
      const position = positions?.get(job.id);
      positions?.delete(job.id);
      if (!job.items.length) continue;
      if (target.root === root && section === 'images') refreshGallery = true;
      if (target.purpose !== 'body' && target.purpose !== 'cover') continue;
      if (!post || post.id !== target.postId || root !== target.root || editor.current !== target.view) {
        unapplied.add(job.id);
      } else if (target.purpose === 'cover' && post.fields.cover === target.cover) {
        const url = job.items[0].url;
        clearAutoSaveBlocksOnEdit(target.postId ?? '');
        setPost(current => current && current.id === target.postId && current.fields.cover === target.cover ?
          { ...current, fields: { ...current.fields, cover: url } } : current);
      } else if (target.purpose === 'body' && target.view && position !== undefined) {
        const view = target.view;
        const before = view.state.sliceDoc(Math.max(0, position - 1), position);
        const after = view.state.sliceDoc(position, position + 1);
        const markdown = job.items.map(imageText).join('\n\n');
        view.dispatch({
          changes: { from: position, insert: (before && before !== '\n' ? '\n\n' : '') + markdown +
            (after && after !== '\n' ? '\n\n' : '') },
          userEvent: 'input.upload'
        });
      } else unapplied.add(job.id);
    }
    if (unapplied.size) setUploads(current => current.map(job => unapplied.has(job.id) ? { ...job, unapplied: true } : job));
    if (refreshGallery && lightboxIndex === null) void loadImages();
  }, [uploads, busy, post, root, section, lightboxIndex]);

  async function openPublish() {
    await saveIfDirty();
    const status = await call('gitStatus', undefined);
    setGit(status);
    setReview(undefined);
    setSelection(status.suggested);
    const articles = status.suggested.filter(path => path.startsWith('content/') && path.toLowerCase().endsWith('.md'));
    setCommitMessage(post && articles.length === 1 && articles[0] === 'content/' + post.id
      ? '更新博客：' + post.fields.title : '更新博客');
    setPublishOpen(true);
  }

  async function previewTheme(theme: string, openArticle: boolean) {
    await saveIfDirty();
    const article = openArticle ? (post && isArticle(post) ? post.id : '') : undefined;
    const notice = await call('preview', { theme, article });
    notify(notice || (openArticle ? '已在浏览器打开文章预览' : '已在浏览器打开首页预览'));
  }

  function editMarkdown(prefix: string, suffix = '', wrap = true) {
    const current = editor.current;
    if (!current || (busyRef.current && wrap)) return;
    const { from, to } = current.state.selection.main;
    const selected = wrap ? current.state.sliceDoc(from, to) : '';
    const insert = prefix + selected + suffix;
    current.dispatch({ changes: { from, to, insert }, selection: { anchor: from + prefix.length + selected.length },
      userEvent: 'input.format', scrollIntoView: true });
    if (writingSection && wrap) current.focus();
  }

  function markLines(prefix: string) {
    const current = editor.current;
    if (!current || busyRef.current) return;
    const { from, to } = current.state.selection.main;
    const doc = current.state.doc;
    const first = doc.lineAt(from);
    const last = doc.lineAt(to > from ? to - 1 : to);
    const text = current.state.sliceDoc(first.from, last.to);
    const marked = text.split('\n').map(line => prefix + line).join('\n');
    current.dispatch({ changes: { from: first.from, to: last.to, insert: marked },
      selection: { anchor: first.from + marked.length }, userEvent: 'input.format', scrollIntoView: true });
    current.focus();
  }

  const visibleEditor = Boolean(post && (section === 'posts') === isArticle(post));
  const articles = useMemo(() => posts.filter(isArticle), [posts]);
  const years = [...new Set(articles.map(item => articleMonth(item.fields.date).slice(0, 4)).filter(Boolean))].sort().reverse();
  const months = [...new Set(articles.filter(item => !year || articleMonth(item.fields.date).startsWith(year + '-'))
    .map(item => articleMonth(item.fields.date).slice(5)).filter(Boolean))].sort();
  const tags = [...new Set(articles.flatMap(item => item.fields.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const categories = [...new Set(articles.flatMap(item => item.fields.categories))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const displayedPosts = section === 'pages' ? posts.filter(item => !isArticle(item)) :
    filterArticles(articles, { search, tag, year, month, draftOnly: filter === 'draft' });

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setLightboxIndex(current => current !== null && images.length ? (current - 1 + images.length) % images.length : null);
        setLightboxZoom(100);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setLightboxIndex(current => current !== null && images.length ? (current + 1) % images.length : null);
        setLightboxZoom(100);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setLightboxZoom(value => Math.min(300, value + 25));
      } else if (event.key === '-') {
        event.preventDefault();
        setLightboxZoom(value => Math.max(50, value - 25));
      } else if (event.key === '0') {
        event.preventDefault();
        setLightboxZoom(100);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, images.length]);
  const filterCount = [search.trim(), tag, year, month, filter === 'draft'].filter(Boolean).length;
  function clearFilters() {
    setSearch(''); setTag(''); setYear(''); setMonth(''); setFilter('all');
  }
  const focusActive = writingSection && visibleEditor && focusWriting;
  const collapsedList = focusActive || (hideArticleList && visibleEditor && section === 'posts');
  const isPublished = Boolean(post && !dirty && publishedVersion === post.version);
  const summaryChars = Array.from((post?.fields.description ?? '').trim()).length;
  const stats = useMemo(() => articleStats(post?.body ?? ''), [post?.body]);
  const headingCheck = useMemo(() => checkHeadingHierarchy(post?.body ?? ''), [post?.body]);
  function jumpToEditorLine(lineNumber: number) {
    if (viewMode === 'preview') setViewMode('split');
    window.requestAnimationFrame(() => {
      const view = editor.current;
      if (!view) return;
      const safeLine = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
      const line = view.state.doc.line(safeLine);
      view.dispatch({
        selection: { anchor: line.from, head: line.to },
        scrollIntoView: true
      });
      view.focus();
    });
  }
  function focusHeadingCard() {
    if (focusWriting) setFocusWriting(false);
    setInspectorOpen(true);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        headingCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
  }
  function applyHeadingFix() {
    if (!post) return;
    const currentBody = editor.current ? editor.current.state.doc.toString() : post.body;
    const fixed = fixHeadingHierarchy(currentBody);
    if (fixed === currentBody) {
      notify(tr('当前标题层级已规范，无需调整', 'Heading hierarchy is already valid'));
      return;
    }
    if (editor.current) {
      editor.current.dispatch({
        changes: { from: 0, to: editor.current.state.doc.length, insert: fixed }
      });
    }
    clearAutoSaveBlocksOnEdit(post.id);
    setPost(current => current?.id === post.id ? { ...current, body: fixed } : current);
    notify(tr('已自动修复 Markdown 标题层级（正文从 H2 开始，Ctrl+Z 可撤销）', 'Markdown heading hierarchy fixed (body starts at H2; Ctrl+Z to undo)'));
  }
  const themeSettingsDirty = Boolean(theme && savedTheme && JSON.stringify(theme.settings) !== JSON.stringify(savedTheme.settings));
  const appSettingsDirty = Boolean(preferences && savedPreferences && (
    (preferences.hugo === 'hugo' ? '' : preferences.hugo).trim() !== (savedPreferences.hugo === 'hugo' ? '' : savedPreferences.hugo).trim() ||
    (preferences.git.trim() || 'git') !== (savedPreferences.git.trim() || 'git')
  ));
  const activeSettingsTab = !root && settingsTab === 'blog' ? 'tools' : settingsTab;
  const settingsTabs: readonly { id: typeof settingsTab; label: string }[] = [
    ...(root ? [{ id: 'blog' as const, label: tr('博客设置', 'Blog Settings') }] : []),
    { id: 'tools', label: tr('工具与外观', 'Tools & UI') },
  ];
  useEffect(() => {
    if (section !== 'settings' || activeSettingsTab !== 'tools') return;
    let active = true;
    void call('hugoInfo', { checkLatest: false }).then(info => {
      if (active) setHugoInfo(info);
    }).catch(() => {});
    return () => { active = false; };
  }, [section, activeSettingsTab, preferences?.hugo]);

  async function checkHugoUpdates() {
    setHugoChecking(true);
    try {
      const info = await call('hugoInfo', { checkLatest: true });
      setHugoInfo(info);
      if (info.checkError) {
        notify(info.checkError, true);
      } else if (!info.installed) {
        notify(tr(`本机未安装 Hugo，最新版本为 v${info.latestVersion}，可一键自动下载`, `Hugo not found locally. Latest is v${info.latestVersion} — click to download.`));
      } else if (info.updateAvailable) {
        notify(tr(`发现新版本 Hugo v${info.latestVersion}（当前 v${info.currentVersion}）`, `Update available: Hugo v${info.latestVersion} (current v${info.currentVersion})`));
      } else {
        notify(tr(`当前 Hugo v${info.currentVersion} 已是最新版本`, `Hugo v${info.currentVersion} is already up to date`));
      }
    } finally {
      setHugoChecking(false);
    }
  }

  async function upgradeHugoNow(force = false) {
    setHugoUpgrading(true);
    try {
      const result = await call('upgradeHugo', { force });
      const latestSettings = await call('settings', undefined);
      setPreferences(latestSettings);
      setSavedPreferences(latestSettings);
      const refreshed = await call('hugoInfo', { checkLatest: false });
      setHugoInfo({ ...refreshed, latestVersion: result.version, updateAvailable: false });
      notify(result.upgraded
        ? tr(`已下载并切换到 Hugo Extended v${result.version}`, `Installed and switched to Hugo Extended v${result.version}`)
        : tr(`当前 Hugo v${result.version} 已是最新版本`, `Hugo v${result.version} is already up to date`));
    } finally {
      setHugoUpgrading(false);
    }
  }

  const articleActions = post && <button type="button" className="icon-button" disabled={busy}
    aria-label={isArticle(post) ? tr('文章操作', 'Post actions') : tr('页面操作', 'Page actions')} title={tr('更多操作', 'More actions')} aria-haspopup="menu"
    onClick={event => showMenu(event, isArticle(post) ? tr('文章操作', 'Post actions') : tr('页面操作', 'Page actions'), [
      [
        { label: tr('复制文件路径', 'Copy File Path'), run: () => void copyText('content/' + post.id, tr('已复制文件路径', 'File path copied')) },
        { label: tr('从磁盘重新加载', 'Reload from Disk'), run: () => void run(async () => {
          if (!(await canLeavePost(tr('从磁盘重载？', 'Reload from Disk?'), tr('重新加载', 'Reload')))) return;
          adopt(await call('readPost', post.id));
          await refreshPosts();
          notify(tr('已重新加载', 'Reloaded'));
        }) }
      ],
      [{ label: !isArticle(post) ? tr('删除页面', 'Delete Page') : post.fields.draft ? tr('删除草稿', 'Delete Draft') : tr('删除文章', 'Delete Post'), danger: true, run: () => {
        setDeleteError('');
        setDeleteTarget({ id: post.id, version: post.version, title: post.fields.title || post.id,
          draft: post.fields.draft, isPage: !isArticle(post), unsaved: dirty || Boolean(recovery) });
      } }]
    ], true)}><Ellipsis size={18} aria-hidden="true" /></button>;
  const navItems = <nav aria-label={tr('工作区', 'Workspace')}>
    {navigation.map(({ id, title, icon: Icon }) => <button key={id} className={section === id ? 'selected' : ''}
      title={title} aria-current={section === id ? 'page' : undefined} aria-label={title} disabled={busy}
      onClick={() => void run(() => navigate(id))}>
      <Icon size={19} aria-hidden="true" /><span>{title}</span>
    </button>)}
  </nav>;

  const activeFullPermalink = post ? (permalinkMap[post.id] || permalink || '') : '';
  const customDraftPath = post && post.fields.url?.trim() && post.fields.url !== saved?.fields.url
    ? formatWebPath('', post.fields.url)
    : '';
  const activeWebPath = customDraftPath || formatWebPath(activeFullPermalink, post?.fields.url);
  const webpOption = <label className="checkbox local-webp" title={tr(
    '仅转换新导入的本地静态 PNG、JPEG 和 AVIF，保留源文件和动图。',
    'Convert new local PNG, JPEG and AVIF imports. Keep originals and animations intact.')}>
    <input type="checkbox" checked={convertWebP} onChange={event => {
      const enabled = event.target.checked;
      setConvertWebP(enabled);
      try { localStorage.setItem('local-image-webp', String(enabled)); } catch { /* Session only. */ }
    }} />
    {tr('转为 WebP', 'Convert to WebP')}
  </label>;
  const saveLabel = post?.fields.draft ? tr('保存草稿', 'Save Draft') : tr('保存文章', 'Save Post');
  const formatSaveTime = (ts: number) => new Date(ts).toLocaleTimeString(locale === 'en' ? 'en-US' : 'zh-CN', {
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const saveStatus = (() => {
    if (autoSaveStatus.phase === 'saving') {
      return {
        dot: 'saving',
        label: tr('正在自动保存…', 'Auto-saving…'),
        title: tr('正在将草稿自动保存到磁盘', 'Saving draft to disk automatically')
      };
    }
    if (activeAutoSaveError && autoSaveStatus.phase === 'error') {
      return {
        dot: 'error',
        label: tr('自动保存失败', 'Auto-save failed'),
        title: autoSaveStatus.message
      };
    }
    if (dirty) {
      if (autoSaveEligibility.eligible) {
        return {
          dot: 'unsaved',
          label: tr('等待自动保存…', 'Auto-save pending…'),
          title: tr('停止输入后将自动保存草稿（Ctrl+S 可立即保存）', 'Draft will auto-save shortly after you stop typing (Ctrl+S to save now)')
        };
      }
      if (autoSaveEligibility.reason === 'empty-title') {
        return {
          dot: 'unsaved',
          label: tr('待填标题后保存', 'Add title to auto-save'),
          title: tr('请填写文章标题后再自动保存草稿', 'Enter a post title before draft auto-save can run')
        };
      }
      if (autoSaveEligibility.reason === 'invalid-url') {
        return {
          dot: 'unsaved',
          label: tr('路径待修正', 'Fix URL to auto-save'),
          title: tr('自定义网址路径必须以单个 / 开头，且不能包含空白或 #', 'Custom URL path must start with a single / and contain no spaces or #')
        };
      }
      if (autoSaveEligibility.reason === 'recovery-pending') {
        return {
          dot: 'unsaved',
          label: tr('待处理恢复副本', 'Recovery pending'),
          title: tr('请先恢复或丢弃本地恢复副本', 'Restore or discard the pending recovery copy first')
        };
      }
      return {
        dot: 'unsaved',
        label: tr('未保存', 'Unsaved'),
        title: autoSaveEligibility.reason === 'recovery-restored'
          ? tr('已恢复到编辑器，请检查后手动保存（Ctrl+S）', 'Restored to editor — review and save manually (Ctrl+S)')
          : tr('非草稿内容需手动保存（Ctrl+S）', 'Published posts require manual save (Ctrl+S)')
      };
    }
    if (post?.fields.draft && autoSaveStatus.phase === 'saved') {
      return {
        dot: '',
        label: tr('已自动保存 ', 'Auto-saved ') + formatSaveTime(autoSaveStatus.savedAt),
        title: tr('草稿已自动保存到磁盘（', 'Draft auto-saved to disk at ') + new Date(autoSaveStatus.savedAt).toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN') + tr('）', '')
      };
    }
    return {
      dot: '',
      label: tr('已保存', 'Saved'),
      title: post?.fields.draft
        ? tr('草稿已开启自动保存，修改后会自动写入磁盘', 'Draft auto-save is enabled — changes save to disk automatically')
        : tr('所有修改已保存到磁盘', 'All changes saved')
    };
  })();
  return <I18nContext.Provider value={i18nValue}><div className={'app' + (focusActive ? ' focus-writing' : '')}>
    <aside className="navigation" hidden={focusActive}>
      <div className="brand">
        <img className="brand-mark" src="./app-icon.png" alt="" />
        <div className="brand-text">
          <span>Hugo Manager</span>
          <small className="brand-version">{APP_VERSION}</small>
        </div>
      </div>
      <button className="project-switch" title={root || tr('切换博客', 'Switch Blog')} aria-label={projectName ? tr('切换博客 ', 'Switch blog ') + projectName : tr('切换博客', 'Switch Blog')} disabled={busy}
        onClick={() => setProjectPicker(true)}>
        <FolderOpen size={20} aria-hidden="true" /><span>{projectName || tr('打开博客目录', 'Open Blog Folder')}</span><ChevronDown className="project-chevron" size={16} aria-hidden="true" />
      </button>
      {navItems}
    </aside>
    {drawer && <Modal title="Hugo Manager" className="drawer" close={() => setDrawer(false)}>
      <button className="project-switch" disabled={busy} onClick={() => {
        setDrawer(false); setProjectPicker(true);
      }}><FolderOpen size={20} aria-hidden="true" />{projectName || tr('打开博客目录', 'Open Blog Folder')}</button>
      {navItems}
    </Modal>}

    <main className="workspace">
      <header className="topbar" hidden={focusActive}>
        <div className="breadcrumb">
          <button className="icon-button nav-toggle" aria-label={tr('打开导航', 'Open navigation')} title={tr('打开导航', 'Open navigation')} onClick={() => setDrawer(true)}><Menu size={20} aria-hidden="true" /></button>
          <span className="breadcrumb-project">{projectName || tr('工作区', 'Workspace')}</span><span aria-hidden="true">/</span><strong>{navigation.find(item => item.id === section)?.title}</strong>
        </div>
        {root && <div className="actions">
          <button className="text-button" disabled={busy} onClick={() => void run(async () => {
            await saveIfDirty();
            const repair = await call('preview', { theme: '' });
            notify(repair ? repair + tr('，已打开预览', ' — preview opened') : tr('已在浏览器打开本地预览', 'Local preview opened in browser'));
          })}>{tr('站点预览', 'Preview Site')}</button>
          <button disabled={busy} onClick={() => void run(openPublish)}>{tr('同步', 'Sync')}</button>
        </div>}
      </header>

      {!root && section !== 'settings' && <div className="empty-page">
        <div className="empty-mark">H</div>
        <h1>{tr('打开或新建 Hugo 博客', 'Open or Create a Hugo Blog')}</h1>
        <p>{tr('选择博客根目录，或选择空文件夹使用内置 Kanso 主题新建博客。', 'Open a Hugo site or choose an empty folder to create a blog with the built-in Kanso theme.')}</p>
        <button className="primary" disabled={busy} onClick={() => void run(openProject)}>{tr('选择博客目录', 'Choose Blog Folder')}</button>
      </div>}

      {root && <div ref={writingRef}
        style={{ '--post-list-width': listWidth + 'px' } as CSSProperties}
        className={'writing' + (collapsedList ? ' hide-post-list' : '') +
          ((compactList && !collapsedList) || !visibleEditor ? ' show-list' : ' show-editor') +
          (resizingPane ? ' is-resizing resizing-' + resizingPane : '')}
        hidden={!writingSection}>
        <aside className="post-list" id="post-list-pane" hidden={collapsedList}>
          <div className="post-list-head">
            <div className="post-list-title">
              <h1>{section === 'pages' ? tr('页面', 'Pages') : tr('文章', 'Posts')}</h1>
              <span className="status-pill state-neutral">{displayedPosts.length}</span>
            </div>
            {section !== 'pages' && <button className="primary compact-primary-btn" disabled={busy} onClick={() => {
              setTitle(''); setSlug(''); setCreation(true);
            }}><Plus size={15} aria-hidden="true" />{tr('新建', 'New')}</button>}
          </div>
          {section === 'pages' ? <div className="page-shortcuts">
            <button disabled={busy} onClick={() => void run(() => navigate('friends'))}>
              <Users size={16} aria-hidden="true" />{tr('管理友情链接', 'Manage Friend Links')}
            </button>
            {specialPages.filter(item => !posts.some(page => [item.id + '.md', item.id + '/index.md', item.id + '/_index.md'].includes(page.id))).map(item =>
              <button key={item.id} disabled={busy} onClick={() => void run(async () => {
                if (!(await canLeavePost(tr('新建页面？', 'Create Page?'), tr('继续新建', 'Create')))) return;
                adopt(await call('createPage', item.id)); setCompactList(false); await refreshPosts();
              })}>{tr('新建' + item.title + '页', 'New ' + item.title + ' Page')}</button>)}
          </div> : <>
            <div className="search-input-wrap">
              <Search size={15} className="search-icon" aria-hidden="true" />
              <input type="search" aria-label={tr('搜索文章', 'Search posts')} placeholder={tr('搜索标题、标签或简介…', 'Search title, tags, or summary…')} value={search}
                onChange={event => setSearch(event.target.value)} />
            </div>
            <div className="tabs article-list-tabs" role="group" aria-label={tr('文章状态', 'Post status')}>
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{tr('全部', 'All')}</button>
              <button type="button" aria-pressed={filter === 'draft'} onClick={() => setFilter('draft')}>{tr('草稿', 'Drafts')}</button>
            </div>
            <details className="article-filters">
              <summary>
                <span className="article-filters-label"><ChevronRight size={14} aria-hidden="true" />{tr('按标签与日期筛选', 'Filter by Tag & Date')}</span>
                {(tag || year || month) && <span className="status-pill state-neutral">{[tag, year, month].filter(Boolean).length}</span>}
              </summary>
              <div className="filters">
                <label className="filter-tag">{tr('标签', 'Tag')}<select value={tag} onChange={event => setTag(event.target.value)}>
                  <option value="">{tr('全部标签', 'All Tags')}</option>{tags.map(value => <option key={value}>{value}</option>)}
                </select></label>
                <label>{tr('年份', 'Year')}<select value={year} onChange={event => { setYear(event.target.value); setMonth(''); }}>
                  <option value="">{tr('全部年份', 'All Years')}</option>{years.map(value => <option key={value}>{value}</option>)}
                </select></label>
                <label>{tr('月份', 'Month')}<select value={month} onChange={event => setMonth(event.target.value)}>
                  <option value="">{tr('全部月份', 'All Months')}</option>{months.map(value => <option key={value} value={value}>{tr(Number(value) + ' 月', 'Month ' + Number(value))}</option>)}
                </select></label>
              </div>
            </details>
            {filterCount > 0 && <div className="filter-summary">
              <span role="status">{tr(`已筛选 ${displayedPosts.length} / ${articles.length} 篇`, `Showing ${displayedPosts.length} / ${articles.length}`)}</span>
              <button className="text-button" onClick={clearFilters}>{tr('清除筛选', 'Clear')}</button>
            </div>}
          </>}
          <div className="list-scroll" aria-busy={busy}>
            {postsError && <div className="list-error"><p className="error-text" role="alert">{postsError}</p>
              <button disabled={busy} onClick={() => void run(refreshPosts)}>{tr('重新读取', 'Reload')}</button></div>}
            {displayedPosts.length === 0 && !busy && !postsError && <p className="muted list-empty-hint">{section === 'pages' ? tr('没有独立页面', 'No standalone pages') : tr('没有符合筛选条件的文章', 'No posts match your filter')}</p>}
            {displayedPosts.map(item => <button key={item.id} disabled={busy} aria-current={post?.id === item.id ? 'true' : undefined}
              className={'post-row' + (post?.id === item.id ? ' active' : '')} onClick={() => void run(() => openPost(item))}
              onContextMenu={event => showMenu(event, tr('文章操作', 'Post actions'), articleMenu(item))}
              onKeyDown={event => menuKey(event, tr('文章操作', 'Post actions'), () => articleMenu(item))}>
              <strong>{item.fields.title || specialPages.find(page => item.id.startsWith(page.id + '/'))?.title || item.id}</strong>
              <span className="post-row-meta">
                <span>{item.fields.date.slice(0, 10) || tr('无日期', 'No date')}</span>
                {item.fields.categories[0] && <small className="post-row-cat">{item.fields.categories[0]}</small>}
                {item.fields.draft && <small className="state-warning">{tr('草稿', 'Draft')}</small>}
                {item.problem && <small className="state-error">{tr('格式异常', 'Invalid')}</small>}
              </span>
            </button>)}
          </div>
        </aside>
        {!collapsedList && <div role="separator" aria-orientation="vertical" aria-label="拖动调整文章列表宽度（双击重置）"
          aria-valuenow={Math.round(listWidth)} aria-valuemin={180} aria-valuemax={520} tabIndex={0}
          title="拖动调整文章列表宽度，双击恢复默认宽度"
          className={'pane-resizer list-resizer' + (resizingPane === 'list' ? ' active' : '')}
          onPointerDown={startListResize}
          onDoubleClick={() => setListWidth(276)}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); setListWidth(value => Math.max(180, value - 16)); }
            if (event.key === 'ArrowRight') { event.preventDefault(); setListWidth(value => Math.min(520, value + 16)); }
            if (event.key === 'Home') { event.preventDefault(); setListWidth(276); }
          }} />}
        {(!post || !visibleEditor) && <div className="empty-page editor-empty">
          <div className="empty-mark"><FileText size={24} aria-hidden="true" /></div>
          <h2>{section === 'pages' ? tr('选择一个独立页面', 'Select a Standalone Page') : tr('开始你的下一篇写作', 'Start Your Next Post')}</h2>
          <p>{section === 'pages' ? tr('从左侧打开已有页面，或使用页面模板快速创建。', 'Open an existing page from the left, or create one from a template.') : tr('从左侧文章列表打开已有内容，或新建一篇草稿。', 'Pick a post on the left to edit, or create a new draft.')}</p>
          {section === 'posts' && <button className="primary" disabled={busy} onClick={() => {
            setTitle(''); setSlug(''); setCreation(true);
          }}><Plus size={16} aria-hidden="true" />{tr('新建文章', 'New Post')}</button>}
        </div>}
        {post && <article ref={editorBoxRef} className={'editor' + (inspectorOpen && !focusActive ? ' has-inspector' : '')}
          hidden={!visibleEditor} aria-busy={busy}
          onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            const files = [...event.dataTransfer.files].filter(file => file.type.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|svg|avif)$/i.test(file.name));
            if (files.length && !busyRef.current) void enqueueUploads(files, uploadTarget('body'));
          }} onPasteCapture={event => {
            const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/'));
            if (files.length) {
              event.preventDefault();
              if (!busyRef.current) void enqueueUploads(files, uploadTarget('body'));
            }
          }}>
            <header className="editor-studio-bar">
              <div className="studio-bar-left">
                {!focusActive && <button className="text-button compact-back" onClick={() => {
                  setHideArticleList(false); setCompactList(true);
                }}><ChevronLeft size={18} aria-hidden="true" />{tr('列表', 'List')}</button>}
                {!focusActive && section === 'posts' && <button type="button" className="icon-button compact-icon layout-list-toggle"
                  title={collapsedList ? tr('显示文章列表', 'Show post list') : tr('隐藏文章列表', 'Hide post list')} aria-label={collapsedList ? tr('显示文章列表', 'Show post list') : tr('隐藏文章列表', 'Hide post list')}
                  aria-controls="post-list-pane" aria-expanded={!collapsedList} onClick={() => {
                    setHideArticleList(!collapsedList);
                    setCompactList(collapsedList);
                  }}><PanelLeft size={18} aria-hidden="true" /></button>}
                <div className="article-states">
                  <span className="article-state" title={saveStatus.title} role="status" aria-live="polite">
                    <span className={'status-dot ' + saveStatus.dot} />
                    <span>{saveStatus.label}</span>
                  </span>
                  <span className={'publication-state ' + (post.fields.draft ? 'state-warning' : isPublished ? 'state-success' : 'state-neutral')}>
                    {post.fields.draft ? tr('草稿', 'Draft') : isPublished ? tr('已推送', 'Pushed') : tr('可发布', 'Ready')}
                  </span>
                  <span className="editor-word-stats muted" title={tr('正文统计与预计阅读时间', 'Word count and estimated reading time')}>
                    {tr(stats.words.toLocaleString() + ' 字' + (stats.minutes > 0 ? ' · ' + stats.minutes + ' 分钟' : ''), stats.words.toLocaleString() + ' words' + (stats.minutes > 0 ? ' · ' + stats.minutes + ' min' : ''))}
                  </span>
                  {headingCheck.issues.length > 0 && <span className="heading-check-group">
                    <button type="button" className="heading-check-badge"
                      title={tr('检测到标题层级问题，点击查看问题详情', 'Heading hierarchy issues found, click to inspect')}
                      onClick={focusHeadingCard}>
                      <AlertTriangle size={13} aria-hidden="true" />
                      <span>{tr(`标题层级 ${headingCheck.issues.length}`, `${headingCheck.issues.length} Headings`)}</span>
                    </button>
                    <button type="button" className="heading-check-fix-btn" disabled={busy}
                      title={tr('一键自动修复 Markdown 标题层级（从 H2 开始）', 'Auto-fix Markdown heading hierarchy (start at H2)')}
                      onClick={applyHeadingFix}>
                      <Sparkles size={12} aria-hidden="true" />
                      <span>{tr('一键修复', 'Fix')}</span>
                    </button>
                  </span>}
                </div>
              </div>

              <div className="tabs view-switch" role="group" aria-label={tr('编辑器视图', 'Editor view')}>
                {([['edit', tr('写作', 'Write')], ['split', tr('对照', 'Split')], ['preview', tr('预览', 'Preview')]] as const).map(([id, label]) =>
                  <button key={id} type="button" aria-pressed={viewMode === id} onClick={() => setViewMode(id)}>{label}</button>)}
              </div>

              <div className="studio-bar-right">
                <button type="button" className="icon-button compact-icon"
                  title={focusActive ? tr('退出专注模式', 'Exit Focus Mode') : tr('专注模式', 'Focus Mode')} aria-label={focusActive ? tr('退出专注模式', 'Exit Focus Mode') : tr('专注模式', 'Focus Mode')}
                  aria-pressed={focusActive} onClick={() => setFocusWriting(value => !value)}>
                  {focusActive ? <Minimize2 size={17} aria-hidden="true" /> : <Maximize2 size={17} aria-hidden="true" />}
                </button>
                {!focusActive && <button type="button"
                  className={'inspector-toggle-btn' + (inspectorOpen ? ' is-open' : '')}
                  aria-controls="editor-inspector-pane" aria-expanded={inspectorOpen}
                  title={inspectorOpen ? tr('收起文章设置侧栏', 'Hide post settings sidebar') : tr('展开文章设置侧栏', 'Show post settings sidebar')}
                  onClick={() => setInspectorOpen(value => !value)}>
                  <SlidersHorizontal size={15} aria-hidden="true" /><span>{tr('设置', 'Settings')}</span>
                </button>}
                <button type="button" className="icon-button compact-icon danger" disabled={busy}
                  title={!isArticle(post) ? tr('删除此页面', 'Delete this page') : post.fields.draft ? tr('删除此草稿', 'Delete this draft') : tr('删除此文章', 'Delete this post')}
                  aria-label={!isArticle(post) ? tr('删除此页面', 'Delete this page') : post.fields.draft ? tr('删除此草稿', 'Delete this draft') : tr('删除此文章', 'Delete this post')}
                  onClick={() => {
                    setDeleteError('');
                    setDeleteTarget({ id: post.id, version: post.version, title: post.fields.title || post.id,
                      draft: post.fields.draft, isPage: !isArticle(post), unsaved: dirty || Boolean(recovery) });
                  }}><Trash2 size={16} aria-hidden="true" /></button>
                {articleActions}
                <button type="button" className="compact-secondary-btn" title={tr('SEO 评分与建议', 'SEO score and suggestions')}
                  onClick={() => setSeoOpen(true)}>SEO</button>
                <button type="button" className={'save-action-btn ' + (dirty ? 'primary' : '')}
                  disabled={busy || !dirty} title={saveLabel + ' (Ctrl+S)'}
                  onClick={() => void run(save)}>
                  {dirty ? <Check size={15} aria-hidden="true" /> : null}
                  <span>{saveLabel}</span>
                </button>
              </div>
            </header>

            {viewMode !== 'preview' && <div className="editor-format-bar" role="toolbar" aria-label={tr('Markdown 格式工具', 'Markdown formatting')}>
              <div className="format-group">
                <button type="button" className="icon-button fmt-btn" title={tr('撤销（Ctrl+Z）', 'Undo (Ctrl+Z)')} aria-label={tr('撤销', 'Undo')} disabled={busy || !history.undo}
                  onClick={() => { if (editor.current) { undo(editor.current); editor.current.focus(); } }}><Undo2 size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('重做（Ctrl+Y）', 'Redo (Ctrl+Y)')} aria-label={tr('重做', 'Redo')} disabled={busy || !history.redo}
                  onClick={() => { if (editor.current) { redo(editor.current); editor.current.focus(); } }}><Redo2 size={16} aria-hidden="true" /></button>
              </div>
              <span className="format-divider" aria-hidden="true" />
              <div className="format-group">
                <button type="button" className="icon-button fmt-btn" title={tr('二级标题', 'Heading 2')} aria-label={tr('二级标题', 'Heading 2')} disabled={busy}
                  onClick={() => markLines('## ')}><Heading2 size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('三级标题', 'Heading 3')} aria-label={tr('三级标题', 'Heading 3')} disabled={busy}
                  onClick={() => markLines('### ')}><Heading3 size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('粗体', 'Bold')} aria-label={tr('粗体', 'Bold')} disabled={busy}
                  onClick={() => editMarkdown('**', '**')}><Bold size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('斜体', 'Italic')} aria-label={tr('斜体', 'Italic')} disabled={busy}
                  onClick={() => editMarkdown('*', '*')}><Italic size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('删除线', 'Strikethrough')} aria-label={tr('删除线', 'Strikethrough')} disabled={busy}
                  onClick={() => editMarkdown('~~', '~~')}><Strikethrough size={16} aria-hidden="true" /></button>
              </div>
              <span className="format-divider" aria-hidden="true" />
              <div className="format-group">
                <button type="button" className="icon-button fmt-btn" title={tr('引用', 'Blockquote')} aria-label={tr('引用', 'Blockquote')} disabled={busy}
                  onClick={() => markLines('> ')}><Quote size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('无序列表', 'Bulleted list')} aria-label={tr('无序列表', 'Bulleted list')} disabled={busy}
                  onClick={() => markLines('- ')}><List size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('待办清单', 'Task list')} aria-label={tr('待办清单', 'Task list')} disabled={busy}
                  onClick={() => markLines('- [ ] ')}><CheckSquare size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('行内代码', 'Inline code')} aria-label={tr('行内代码', 'Inline code')} disabled={busy}
                  onClick={() => editMarkdown('`', '`')}><Code size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('代码块', 'Code block')} aria-label={tr('代码块', 'Code block')} disabled={busy}
                  onClick={() => editMarkdown('\n\n```text\n', '\n```\n\n')}><FileCode size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('插入表格', 'Insert table')} aria-label={tr('插入表格', 'Insert table')} disabled={busy}
                  onClick={() => editMarkdown(tr('\n\n| 栏目一 | 栏目二 |\n| --- | --- |\n| ', '\n\n| Column 1 | Column 2 |\n| --- | --- |\n| '), tr(' | 内容 |\n\n', ' | Value |\n\n'))}><Table size={16} aria-hidden="true" /></button>
                <button type="button" className="icon-button fmt-btn" title={tr('插入链接 / 关联站内文章', 'Insert Link / Related Post')} aria-label={tr('插入链接或关联文章', 'Insert link or related post')} disabled={busy}
                  onClick={openLinkPicker}><Link2 size={16} aria-hidden="true" /></button>
              </div>
              <span className="format-divider" aria-hidden="true" />
              <div className="format-group format-media-group">
                <button type="button" className="text-button fmt-text-btn" disabled={busy} aria-haspopup="menu"
                  onClick={event => showMenu(event, tr('插入图片', 'Insert image'), uploadMenu(false), true)}>
                  <Image size={15} aria-hidden="true" /><span>{tr('插图', 'Image')}</span><ChevronDown size={13} aria-hidden="true" />
                </button>
                {webpOption}
              </div>
              <button type="button" className="text-button fmt-text-btn guide-button" title={tr('打开 Markdown 使用指引', 'Open Markdown Guide')}
                onClick={() => setShowGuide(true)}>
                <CircleHelp size={15} aria-hidden="true" /><span>{tr('语法', 'Guide')}</span>
              </button>
            </div>}

            {recovery && <div className="draft-recovery" aria-label={tr('本地草稿恢复', 'Local draft recovery')}>
              <div><strong>{tr('有可恢复的本地草稿', 'Recoverable local draft found')}</strong>
                <small className="muted">{new Date(recovery.savedAt).toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN')}
                  {recovery.post.version !== saved?.version ? tr(' · 磁盘文件此后有变动', ' · Disk file changed since') : ''}</small></div>
              <div className="actions">
                <button type="button" disabled={busy} onClick={() => void resolveRecovery(true)}>{tr('恢复草稿', 'Restore Draft')}</button>
                <button type="button" className="text-button" disabled={busy} onClick={() => void resolveRecovery(false)}>{tr('丢弃副本', 'Discard')}</button>
              </div>
            </div>}

            <div ref={editorWorkspaceRef} className="editor-workspace"
              style={{ '--inspector-width': inspectorWidth + 'px' } as CSSProperties}>
              <div className="editor-stage">
                <div ref={panesRef} id="writing-area-pane"
                  style={{ '--split-left': splitRatio + 'fr', '--split-right': (100 - splitRatio) + 'fr' } as CSSProperties}
                  className={'editor-panes mode-' + viewMode}>
                  <div className="source-pane" hidden={viewMode === 'preview'}>
                    <div className="doc-title-area">
                      <input aria-label={tr('文章标题', 'Post Title')} className="article-title doc-title-input"
                        placeholder={isArticle(post) ? tr('输入文章标题…', 'Enter post title…') : tr('输入页面标题…', 'Enter page title…')}
                        value={post.fields.title} disabled={busy}
                        onChange={event => changeField('title', event.target.value)}
                        onKeyDown={event => {
                          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                          event.preventDefault();
                          editor.current?.focus();
                        }} />
                      <div className="doc-quick-meta">
                        <span className="quick-meta-date">{post.fields.date ? post.fields.date.slice(0, 10) : tr('未设日期', 'No date')}</span>
                        {post.fields.categories.map(item => <span key={'cat-' + item} className="quick-meta-pill is-cat">{item}</span>)}
                        {post.fields.tags.slice(0, 4).map(item => <span key={'tag-' + item} className="quick-meta-pill">#{item}</span>)}
                        {post.fields.tags.length > 4 && <span className="quick-meta-pill">+{post.fields.tags.length - 4}</span>}
                        {post.fields.cover.trim() && <span className="quick-meta-pill is-cover">{tr('已设封面', 'Cover set')}</span>}
                        {!focusActive && <button type="button" className="quick-meta-trigger"
                          onClick={() => setInspectorOpen(true)}>
                          {!post.fields.categories.length && !post.fields.tags.length && !post.fields.cover.trim()
                            ? tr('+ 设置封面、分类与简介', '+ Set cover, categories & summary') : tr('编辑属性', 'Edit properties')}
                        </button>}
                      </div>
                    </div>
                    <div className="source-body"
                      onContextMenu={event => showMenu(event, tr('正文编辑操作', 'Editor actions'), editorMenu())}
                      onKeyDown={event => menuKey(event, tr('正文编辑操作', 'Editor actions'), editorMenu)}>
                      <MarkdownEditor key={post.id + editorRevision} value={post.body} locked={busy} view={editor}
                        historyChanged={(canUndo, canRedo) => setHistory(previous => previous.undo === canUndo && previous.redo === canRedo
                          ? previous : { undo: canUndo, redo: canRedo })}
                        change={body => {
                          clearAutoSaveBlocksOnEdit(post.id);
                          setPost(current => current?.id === post.id ? { ...current, body } : current);
                        }} />
                    </div>
                  </div>
                  {viewMode === 'split' && <div role="separator" aria-orientation="vertical" aria-label={tr('拖动调整编辑与预览宽度比例（双击平分）', 'Drag to resize editor and preview split (double-click to reset)')}
                    aria-valuenow={Math.round(splitRatio)} aria-valuemin={22} aria-valuemax={78} tabIndex={0}
                    title={tr('拖动调整编辑区与预览区比例，双击恢复 50:50', 'Drag to resize split, double-click to reset 50:50')}
                    className={'pane-resizer split-resizer' + (resizingPane === 'split' ? ' active' : '')}
                    onPointerDown={startSplitResize}
                    onDoubleClick={() => setSplitRatio(50)}
                    onKeyDown={event => {
                      if (event.key === 'ArrowLeft') { event.preventDefault(); setSplitRatio(value => Math.max(22, value - 4)); }
                      if (event.key === 'ArrowRight') { event.preventDefault(); setSplitRatio(value => Math.min(78, value + 4)); }
                      if (event.key === 'Home') { event.preventDefault(); setSplitRatio(50); }
                    }} />}
                  {viewMode !== 'edit' && <section className="preview-pane" aria-label={tr('文章预览', 'Post preview')} tabIndex={0}>
                    <div className="kanso-preview-card">
                      <header className="kanso-preview-header">
                        <div className="kanso-preview-meta">
                          {post.fields.categories.map(item => <span key={item} className="preview-cat-pill">{item}</span>)}
                          {post.fields.draft && <span className="status-pill state-warning">{tr('草稿', 'Draft')}</span>}
                          <span className="muted">{post.fields.date ? post.fields.date.slice(0, 10) : tr('未设置日期', 'No date')}</span>
                          <span className="muted">·</span>
                          <span className="muted">{tr(stats.words.toLocaleString() + ' 字' + (stats.minutes > 0 ? ' · 约 ' + stats.minutes + ' 分钟阅读' : ''), stats.words.toLocaleString() + ' words' + (stats.minutes > 0 ? ' · ~' + stats.minutes + ' min read' : ''))}</span>
                        </div>
                        <h1>{post.fields.title.trim() || tr('未命名文章', 'Untitled Post')}</h1>
                      </header>
                      <CoverPreview key={post.id + ':' + post.fields.cover} cover={post.fields.cover} id={post.id} />
                      <PreviewBody body={post.body} id={post.id} outline />
                      {post.fields.tags.length > 0 && <footer className="kanso-preview-tags">
                        {post.fields.tags.map(item => <span key={item} className="preview-tag-pill">#{item}</span>)}
                      </footer>}
                    </div>
                  </section>}
                </div>
              </div>

              {inspectorOpen && !focusActive && <div role="separator" aria-orientation="vertical" aria-label={tr('拖动调整文章设置侧栏宽度（双击重置）', 'Drag to resize settings sidebar (double-click to reset)')}
                aria-valuenow={Math.round(inspectorWidth)} aria-valuemin={240} aria-valuemax={560} tabIndex={0}
                title={tr('拖动调整文章设置侧栏宽度，双击恢复默认宽度', 'Drag to resize sidebar, double-click to reset')}
                className={'pane-resizer inspector-resizer' + (resizingPane === 'inspector' ? ' active' : '')}
                onPointerDown={startInspectorResize}
                onDoubleClick={() => setInspectorWidth(320)}
                onKeyDown={event => {
                  if (event.key === 'ArrowLeft') { event.preventDefault(); setInspectorWidth(value => Math.min(560, value + 16)); }
                  if (event.key === 'ArrowRight') { event.preventDefault(); setInspectorWidth(value => Math.max(240, value - 16)); }
                  if (event.key === 'Home') { event.preventDefault(); setInspectorWidth(320); }
                }} />}

              {inspectorOpen && !focusActive && <aside id="editor-inspector-pane" className="editor-inspector" aria-label={tr('文章设置侧栏', 'Post settings sidebar')}>
                <div className="inspector-head">
                  <h2><PanelRight size={16} aria-hidden="true" />{tr('文章设置', 'Post Settings')}</h2>
                  <button type="button" className="icon-button compact-icon" aria-label={tr('关闭文章设置', 'Close post settings')} title={tr('收起侧栏', 'Collapse sidebar')}
                    onClick={() => setInspectorOpen(false)}><X size={16} aria-hidden="true" /></button>
                </div>
                <div className="inspector-scroll">
                  <section className="inspector-card">
                    <h3>{tr('发布与时间', 'Publishing & Date')}</h3>
                    <label className="checkbox inspector-draft-toggle">
                      <input type="checkbox" disabled={busy} checked={post.fields.draft}
                        onChange={event => changeField('draft', event.target.checked)} />
                      <span>{tr('设为草稿（发布时自动跳过）', 'Mark as Draft (excluded when publishing)')}</span>
                    </label>
                    <PostTime field="date" value={post.fields.date} disabled={busy}
                      onChange={date => changeField('date', date)} onError={message => notify(message, true)} />
                    {Date.parse(post.fields.date) > Date.now() && <small className="muted">{tr(
                      '文章日期在未来，Hugo 默认会跳过这篇文章。同步到公开仓库后，源码会立即可见。',
                      'Hugo skips future posts by default. Syncing to a public repository makes the source visible immediately.'
                    )}</small>}
                    <PostTime field="lastmod" value={post.fields.lastmod ?? ''} disabled={busy}
                      onChange={date => changeField('lastmod', date)} onError={message => notify(message, true)} />
                  </section>

                  <section className="inspector-card">
                    <div className="inspector-card-head">
                      <h3>{tr('封面图片', 'Cover Image')}</h3>
                      {post.fields.cover.trim() && <button type="button" className="text-button compact-text-btn danger" disabled={busy}
                        onClick={() => changeField('cover', '')}>{tr('清除', 'Clear')}</button>}
                    </div>
                    {post.fields.cover.trim() ? (
                      <div className="inspector-cover-thumb">
                        <ResolvedImage key={post.id + ':' + post.fields.cover} src={post.fields.cover} id={post.id} alt={tr('封面预览', 'Cover preview')}
                          fallback={<span className="muted">{tr('无法加载封面预览', 'Unable to load cover preview')}</span>} />
                      </div>
                    ) : (
                      <button type="button" className="inspector-cover-empty" disabled={busy}
                        onClick={event => showMenu(event, tr('选择封面', 'Choose cover'), uploadMenu(true), true)}>
                        <Image size={20} aria-hidden="true" />
                        <span>{tr('点击选择或上传文章封面', 'Click to choose or upload cover')}</span>
                      </button>
                    )}
                    <input aria-label={tr('封面图片地址', 'Cover image URL')} placeholder={tr('输入图片 URL 或 /images/...', 'Enter image URL or /images/...')} disabled={busy}
                      value={post.fields.cover} onChange={event => changeField('cover', event.target.value)} />
                    <div className="inspector-cover-actions">
                      <button type="button" className="compact-secondary-btn" disabled={busy}
                        onClick={() => void run(() => browseGallery('cover'))}>
                        <Image size={14} aria-hidden="true" />{tr('从图库选', 'Gallery')}
                      </button>
                      <button type="button" className="compact-secondary-btn" disabled={busy}
                        onClick={() => void chooseAndUpload('cover')}>
                        <Upload size={14} aria-hidden="true" />{tr('本地上传', 'Upload')}
                      </button>
                    </div>
                  </section>

                  {isArticle(post) && <section className="inspector-card">
                    <h3>{tr('分类与标签', 'Categories & Tags')}</h3>
                    <div className="inspector-taxonomy-block">
                      <span className="taxonomy-label"><Tag size={13} aria-hidden="true" />{tr('分类', 'Categories')}</span>
                      <div className="taxonomy-chips">
                        {post.fields.categories.map(item => <span key={item} className="taxonomy-chip">
                          <span>{item}</span>
                          <button type="button" className="chip-remove" disabled={busy} aria-label={tr('移除分类 ', 'Remove category ') + item}
                            onClick={() => removeTaxonomy('categories', item)}><X size={12} aria-hidden="true" /></button>
                        </span>)}
                        <input className="taxonomy-input" aria-label={tr('添加分类', 'Add category')} disabled={busy} value={categoryDraft}
                          placeholder={post.fields.categories.length ? tr('继续添加…', 'Add more…') : tr('输入分类，回车添加…', 'Type category, press Enter…')}
                          onChange={event => setCategoryDraft(event.target.value)}
                          onBlur={() => { if (categoryDraft.trim()) addTaxonomy('categories', categoryDraft); }}
                          onKeyDown={event => {
                            if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
                              event.preventDefault();
                              addTaxonomy('categories', categoryDraft);
                            } else if (event.key === 'Backspace' && !categoryDraft && post.fields.categories.length) {
                              removeTaxonomy('categories', post.fields.categories.at(-1)!);
                            }
                          }} />
                      </div>
                      {(() => {
                        const availableCategories = categories.filter(item => !post.fields.categories.includes(item));
                        if (!availableCategories.length) return null;
                        const limit = 8;
                        const visibleCategories = showAllCategories ? availableCategories : availableCategories.slice(0, limit);
                        const hiddenCount = availableCategories.length - visibleCategories.length;
                        return <div className={'taxonomy-suggestions' + (showAllCategories ? ' is-expanded' : '')}>
                          {visibleCategories.map(item =>
                            <button key={item} type="button" className="taxonomy-suggest" disabled={busy}
                              onClick={() => addTaxonomy('categories', item)}><Plus size={11} aria-hidden="true" />{item}</button>)}
                          {availableCategories.length > limit && (
                            <button type="button" className="taxonomy-suggest taxonomy-toggle" disabled={busy}
                              aria-expanded={showAllCategories}
                              onClick={() => setShowAllCategories(value => !value)}>
                              {showAllCategories
                                ? <><ChevronUp size={11} aria-hidden="true" />{tr('收起', 'Collapse')}</>
                                : <><ChevronDown size={11} aria-hidden="true" />{tr(`展开更多 (${hiddenCount})`, `Show ${hiddenCount} more`)}</>}
                            </button>
                          )}
                        </div>;
                      })()}
                    </div>
                    <div className="inspector-taxonomy-block">
                      <span className="taxonomy-label"><Tag size={13} aria-hidden="true" />{tr('标签', 'Tags')}</span>
                      <div className="taxonomy-chips">
                        {post.fields.tags.map(item => <span key={item} className="taxonomy-chip">
                          <span>{item}</span>
                          <button type="button" className="chip-remove" disabled={busy} aria-label={tr('移除标签 ', 'Remove tag ') + item}
                            onClick={() => removeTaxonomy('tags', item)}><X size={12} aria-hidden="true" /></button>
                        </span>)}
                        <input className="taxonomy-input" aria-label={tr('添加标签', 'Add tag')} disabled={busy} value={tagDraft}
                          placeholder={post.fields.tags.length ? tr('继续添加…', 'Add more…') : tr('输入标签，回车添加…', 'Type tag, press Enter…')}
                          onChange={event => setTagDraft(event.target.value)}
                          onBlur={() => { if (tagDraft.trim()) addTaxonomy('tags', tagDraft); }}
                          onKeyDown={event => {
                            if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
                              event.preventDefault();
                              addTaxonomy('tags', tagDraft);
                            } else if (event.key === 'Backspace' && !tagDraft && post.fields.tags.length) {
                              removeTaxonomy('tags', post.fields.tags.at(-1)!);
                            }
                          }} />
                      </div>
                      {(() => {
                        const availableTags = tags.filter(item => !post.fields.tags.includes(item));
                        if (!availableTags.length) return null;
                        const limit = 12;
                        const visibleTags = showAllTags ? availableTags : availableTags.slice(0, limit);
                        const hiddenCount = availableTags.length - visibleTags.length;
                        return <div className={'taxonomy-suggestions' + (showAllTags ? ' is-expanded' : '')}>
                          {visibleTags.map(item =>
                            <button key={item} type="button" className="taxonomy-suggest" disabled={busy}
                              onClick={() => addTaxonomy('tags', item)}><Plus size={11} aria-hidden="true" />{item}</button>)}
                          {availableTags.length > limit && (
                            <button type="button" className="taxonomy-suggest taxonomy-toggle" disabled={busy}
                              aria-expanded={showAllTags}
                              onClick={() => setShowAllTags(value => !value)}>
                              {showAllTags
                                ? <><ChevronUp size={11} aria-hidden="true" />{tr('收起', 'Collapse')}</>
                                : <><ChevronDown size={11} aria-hidden="true" />{tr(`展开更多 (${hiddenCount})`, `Show ${hiddenCount} more`)}</>}
                            </button>
                          )}
                        </div>;
                      })()}
                    </div>
                  </section>}

                  <section className="inspector-card">
                    <div className="inspector-card-head">
                      <label htmlFor={summaryInputId} className="inspector-card-title">{tr('文章简介（SEO）', 'Summary (SEO)')}</label>
                      <span className="summary-count muted">{summaryChars > 0 ? tr(summaryChars + ' 字', summaryChars + ' chars') : tr('自动摘录', 'Auto')}</span>
                    </div>
                    <textarea id={summaryInputId} className="summary-input" rows={3} disabled={busy}
                      value={post.fields.description ?? ''}
                      placeholder={tr('填写文章简介（用于列表卡片摘要与 SEO 描述）', 'Short summary for post cards and SEO meta description')}
                      onChange={event => changeField('description', event.target.value)} />
                    <div className="inspector-summary-actions">
                      <button type="button" className="compact-secondary-btn" disabled={busy || !post.body.trim()}
                        onClick={() => void (async () => {
                          const extracted = extractArticleSummary(post.body, 160);
                          if (!extracted) { notify(tr('正文中暂无可用于生成简介的文字。', 'No text found in body to extract summary.')); return; }
                          const current = (post.fields.description ?? '').trim();
                          if (current && current !== extracted && !(await askConfirm(
                            tr('当前已有文章简介，要用正文开头自动摘录的内容替换吗？', 'Replace existing summary with an excerpt extracted from the post body?'),
                            { title: tr('替换文章简介？', 'Replace Summary?'), confirmLabel: tr('替换简介', 'Replace') }
                          ))) return;
                          changeField('description', extracted);
                        })()}><Sparkles size={14} aria-hidden="true" />{tr('提取摘要', 'Extract')}</button>
                      <button type="button" className="compact-secondary-btn" aria-expanded={summaryCardOpen} aria-pressed={summaryCardOpen}
                        onClick={() => setSummaryCardOpen(value => !value)}><Eye size={14} aria-hidden="true" />{tr('卡片预览', 'Card Preview')}</button>
                    </div>
                    {summaryCardOpen && <ArticleSummaryCard post={post} />}
                  </section>

                  <section ref={headingCardRef} className="inspector-card heading-check-card">
                    <div className="inspector-card-head">
                      <h3>{tr('Heading 层级检查', 'Heading Hierarchy')}</h3>
                      <span className={'status-pill ' + (headingCheck.issues.length ? 'state-warning' : 'state-success')}>
                        {headingCheck.issues.length
                          ? tr(`${headingCheck.issues.length} 处需调整`, `${headingCheck.issues.length} issue${headingCheck.issues.length > 1 ? 's' : ''}`)
                          : tr('层级规范', 'Valid')}
                      </span>
                    </div>
                    <p className="muted heading-check-hint">
                      {tr('文章标题由主题生成 H1，Markdown 正文建议从 H2 开始并逐级递增。', 'Theme generates H1 for the title. Markdown body should start at H2 without skipping levels.')}
                    </p>
                    {headingCheck.issues.length > 0 && <>
                      <ul className="heading-check-list">
                        {headingCheck.issues.map(issue => (
                          <li key={`${issue.line}:${issue.kind}`}>
                            <button type="button" className="heading-check-item" onClick={() => jumpToEditorLine(issue.line)}>
                              <span className="heading-check-line">L{issue.line}</span>
                              <span className="heading-check-msg">
                                <strong>{`H${issue.level}`}</strong>{' '}
                                {issue.kind === 'h1'
                                  ? tr('正文请勿使用 H1（应改为 H2）', 'Avoid H1 in body (use H2)')
                                  : issue.kind === 'start'
                                    ? tr('正文首个标题应为 H2', 'First heading should be H2')
                                    : tr(`跳级，建议 ≤ H${issue.expectedMax}`, `Skipped level, expected ≤ H${issue.expectedMax}`)}
                                {issue.text ? ` · ${issue.text}` : ''}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      <button type="button" className="compact-secondary-btn" disabled={busy} onClick={applyHeadingFix}>
                        <Sparkles size={14} aria-hidden="true" />{tr('自动修复层级', 'Auto-Fix Headings')}
                      </button>
                    </>}
                    {headingCheck.issues.length === 0 && headingCheck.headings.length > 0 && (
                      <small className="muted">
                        {tr(`已检查 ${headingCheck.headings.length} 个标题，均符合 H2+ 规范。`, `Checked ${headingCheck.headings.length} heading(s), all follow H2+ hierarchy.`)}
                      </small>
                    )}
                  </section>

                  <details className="inspector-card inspector-advanced" onToggle={event => setPropertiesOpen(event.currentTarget.open)}>
                    <summary><ChevronRight size={15} aria-hidden="true" />{tr('网址与文件位置', 'URL & File Path')}</summary>
                    <div className="inspector-advanced-body">
                      <div className="property-group">
                        <label>{tr('自定义路径', 'Custom URL Path')}<input value={post.fields.url ?? ''} disabled={busy}
                          placeholder="/my-article/" aria-describedby="post-url-help"
                          onChange={event => changeField('url', event.target.value)} /></label>
                        <small className="muted" id="post-url-help">{tr('留空时由 Hugo 自动生成网址。', 'Leave blank to let Hugo generate the URL automatically.')}</small>
                      </div>
                      <div className="property-group">
                        <span className="field-label">{tr('网页路径', 'Web Path')}</span>
                        <div className="property-value">
                          {activeWebPath ? <code>{activeWebPath}</code>
                            : permalinksLoading || permalinkLoading ? <span className="muted" role="status">{tr('正在获取…', 'Loading…')}</span>
                            : <span className="muted">{tr('尚未生成路径。', 'No path generated yet.')}</span>}
                          <button type="button" className="icon-button compact-icon" disabled={busy || !activeWebPath}
                            title={tr('复制网页路径', 'Copy web path')} aria-label={tr('复制网页路径', 'Copy web path')}
                            onClick={() => void copyText(activeWebPath, tr('已复制网页路径', 'Web path copied'))}><Copy size={14} aria-hidden="true" /></button>
                        </div>
                      </div>
                      <div className="property-group">
                        <span className="field-label">{tr('浏览器网址', 'Permalink')}</span>
                        <div className="property-value">
                          {permalinkLoading ? <span className="muted" role="status">{tr('正在获取…', 'Loading…')}</span>
                            : permalinkError ? <small className="error-text" role="alert">{permalinkError}</small>
                            : permalink ? <code>{permalink}</code>
                            : <span className="muted">{tr('尚未生成网址。', 'No URL generated yet.')}</span>}
                          <div className="actions">
                            <button type="button" className="icon-button compact-icon" disabled={busy || permalinkLoading || !permalink || Boolean(permalinkError)}
                              title={tr('复制网址', 'Copy URL')} aria-label={tr('复制网址', 'Copy URL')}
                              onClick={() => void copyText(permalink, tr('已复制浏览器网址', 'Permalink copied'))}><Copy size={14} aria-hidden="true" /></button>
                            <button type="button" className="icon-button compact-icon" disabled={permalinkLoading} title={tr('刷新网址', 'Refresh URL')} aria-label={tr('刷新网址', 'Refresh URL')}
                              onClick={() => setPermalinkRefresh(value => value + 1)}><RefreshCw size={14} aria-hidden="true" /></button>
                          </div>
                        </div>
                        {dirty && permalink && !permalinkLoading && !permalinkError && <small className="muted">{tr('显示已保存版本的网址。', 'Showing URL of last saved version.')}</small>}
                      </div>
                      <div className="property-group">
                        <span className="field-label">{tr('文件路径', 'File Path')}</span>
                        <div className="property-value">
                          <code>content/{post.id}</code>
                          <button type="button" className="icon-button compact-icon" disabled={busy} title={tr('复制文件路径', 'Copy file path')} aria-label={tr('复制文件路径', 'Copy file path')}
                            onClick={() => void copyText('content/' + post.id, tr('已复制文件路径', 'File path copied'))}><Copy size={14} aria-hidden="true" /></button>
                        </div>
                      </div>
                      {fileName.editable && <form className="property-group" onSubmit={event => {
                        event.preventDefault();
                        if (busy || recovery || !fileNameDraft.trim() || fileNameDraft.trim() === fileName.name) return;
                        void run(async () => {
                          const base = await saveIfDirty();
                          if (!base) return;
                          const renamed = await call('renamePost', { id: base.id, name: fileNameDraft, version: base.version });
                          adopt(renamed);
                          await refreshPosts();
                          notify(tr('已重命名。发布时请检查旧路径的删除和新路径的新增。', 'Renamed. Check both old removal and new file when publishing.'));
                        });
                      }}>
                        <label htmlFor="post-file-name">{fileName.bundle ? tr('页面包文件夹名', 'Page Bundle Folder') : tr('重命名文件', 'Rename File')}</label>
                        <div className="inspector-date-row">
                          <input id="post-file-name" value={fileNameDraft} disabled={busy}
                            onChange={event => setFileNameDraft(event.target.value)} />
                          <button className="compact-secondary-btn" disabled={busy || Boolean(recovery) || !fileNameDraft.trim() || fileNameDraft.trim() === fileName.name}
                            title={recovery ? tr('请先处理待恢复的本地副本', 'Resolve local recovery copy first') : undefined}>{tr('重命名', 'Rename')}</button>
                        </div>
                      </form>}
                      {isArticle(post) && <details className="taxonomy-bulk">
                        <summary>{tr('批量逗号编辑分类与标签', 'Bulk Edit Categories & Tags')}</summary>
                        <div className="property-group">
                          <label>{tr('分类（逗号分隔）', 'Categories (comma-separated)')}<input disabled={busy} value={categoryText}
                            onChange={event => {
                              setCategoryText(event.target.value);
                              changeField('categories', event.target.value.split(/[,，]/).map(value => value.trim()).filter(Boolean));
                            }} /></label>
                          <label>{tr('标签（逗号分隔）', 'Tags (comma-separated)')}<input disabled={busy} value={tagText}
                            onChange={event => {
                              setTagText(event.target.value);
                              changeField('tags', event.target.value.split(/[,，]/).map(value => value.trim()).filter(Boolean));
                            }} /></label>
                        </div>
                      </details>}
                    </div>
                  </details>
                </div>
              </aside>}
            </div>

            <footer className="editor-footer" hidden={focusActive && !(dirty && (recoveryFailed || activeAutoSaveError))}>
              <div className="editor-footer-paths">
                <span className="editor-footer-path" title={tr('本地文件路径', 'Local file path')}>content/{post.id}</span>
                {activeWebPath && (
                  <button type="button" className="text-button compact-text-btn editor-web-path"
                    title={tr('网页路径：', 'Web path: ') + (activeFullPermalink || activeWebPath) + tr('（点击复制）', ' (click to copy)')}
                    onClick={() => void copyText(activeWebPath, tr('已复制网页路径', 'Web path copied'))}>
                    <Globe size={12} aria-hidden="true" />
                    <code>{activeWebPath}</code>
                  </button>
                )}
              </div>
              <div className="actions">
                {activeAutoSaveError && autoSaveStatus.phase === 'error' && <>
                  <small className="error-text" role="status">{tr('自动保存失败：', 'Auto-save failed: ')}{autoSaveStatus.message}</small>
                  {!autoSaveStatus.conflict && <button type="button" className="text-button compact-text-btn" disabled={busy}
                    onClick={() => void run(save)}>{tr('重试保存', 'Retry Save')}</button>}
                </>}
                {dirty && !activeAutoSaveError && recoveryFailed && !recovery && <small className="error-text" role="status">{tr('草稿副本写入失败，请手动保存', 'Recovery save failed — please save manually')}</small>}
                <button type="button" className="text-button compact-text-btn" disabled={busy} title={tr('从磁盘重新读取文章', 'Reload file from disk')} onClick={() => void run(async () => {
                  if (!(await canLeavePost(tr('从磁盘重载？', 'Reload from Disk?'), tr('重新加载', 'Reload')))) return;
                  adopt(await call('readPost', post.id));
                  await refreshPosts();
                  notify(tr('文章已重新加载', 'Reloaded from disk'));
                })}>{tr('从磁盘重载', 'Reload')}</button>
              </div>
            </footer>
          </article>}
      </div>}

      {root && section === 'taxonomies' && <TaxonomyPage
        articles={articles}
        activePostId={post?.id}
        permalinks={permalinkMap}
        permalinksLoading={permalinksLoading}
        permalinksError={permalinksError}
        busy={busy}
        onOpenPost={item => void run(async () => {
          if (await openPost(item)) setSection('posts');
        })}
        onFilterByTag={selectedTag => {
          setSearch('');
          setTag(selectedTag);
          setYear('');
          setMonth('');
          setFilter('all');
          setCompactList(true);
          setHideArticleList(false);
          setSection('posts');
        }}
        onRefreshPermalinks={() => setPermalinkRefresh(value => value + 1)}
        onCopyPath={webPath => void copyText(webPath, tr('已复制网页路径', 'Web path copied'))}
      />}

      {root && <FriendsPage
        friends={friends}
        savedFriends={savedFriends}
        error={friendsError}
        busy={busy}
        hidden={section !== 'friends'}
        pickedAvatar={pickedFriendAvatar}
        onClearPickedAvatar={() => setPickedFriendAvatar('')}
        onReload={() => void run(loadFriends)}
        onChangeDraft={setFriends}
        onSaveAll={saveFriendsList}
        onOpenLink={url => void run(() => call('openLink', url))}
        onPickAvatarFromGallery={() => void run(() => browseGallery('friend-avatar'))}
        onUploadAvatar={uploadFriendAvatar}
        askConfirm={askConfirm}
      />}

      {root && section === 'images' && <section className="page gallery-page" aria-busy={busy}>
        <div className="page-heading">
          <div><h1 ref={galleryHeading} tabIndex={-1}>{tr('图片库', 'Image Gallery')}</h1>
            {galleryTarget && <p className="page-subtitle muted">
              {galleryTarget === 'friend-avatar' ? tr('为友情链接选择头像 / 图标', 'Choose an avatar / icon for your friend link') : galleryTarget === 'cover' ? tr('为当前文章选择封面', 'Choose a cover image for the active post') : tr('选择要插入当前正文的图片', 'Choose an image to insert into your post')}
            </p>}
          </div>
          <div className="actions">
            {galleryTarget && <button type="button" disabled={busy} onClick={() => returnToWriting()}>
              <ChevronLeft size={16} aria-hidden="true" />{galleryTarget === 'friend-avatar' ? tr('返回友链', 'Back to Friends') : tr('返回编辑', 'Back to Editor')}
            </button>}
            {webpOption}
            <button className={galleryTarget ? undefined : 'primary'} disabled={busy}
              onClick={() => void chooseAndUpload('library')}>
              <Plus size={16} aria-hidden="true" />{tr('添加图片', 'Add Images')}
            </button>
          </div>
        </div>
        <div className="page-tools gallery-tools">
          <small className="muted">{tr('按文件修改时间筛选', 'Filtered by file modified time')}</small>
        </div>
        <form className="image-filters" onSubmit={event => { event.preventDefault(); void run(() => loadImages(imageFilters)); }}>
          <label>{tr('图片名称', 'Image Name')}<input type="search" value={imageFilters.search} onChange={event => setImageFilters({ ...imageFilters, search: event.target.value })} /></label>
          <label>{tr('开始日期', 'From')}<input type="date" max={imageFilters.to || undefined} value={imageFilters.from}
            onChange={event => setImageFilters({ ...imageFilters, from: event.target.value })} /></label>
          <label>{tr('结束日期', 'To')}<input type="date" min={imageFilters.from || undefined} value={imageFilters.to}
            onChange={event => setImageFilters({ ...imageFilters, to: event.target.value })} /></label>
          <label>{tr('排序', 'Sort')}<select value={imageFilters.sort} onChange={event => setImageFilters({
            ...imageFilters, sort: event.target.value === 'oldest' ? 'oldest' : 'newest'
          })}><option value="newest">{tr('最新优先', 'Newest first')}</option><option value="oldest">{tr('最早优先', 'Oldest first')}</option></select></label>
          <div className="actions">
            {(imageFilters.search || imageFilters.from || imageFilters.to || imageFilters.sort !== 'newest') &&
              <button type="button" className="text-button" disabled={busy} onClick={() => void run(async () => {
                setImageFilters(emptyImageSearch); await loadImages(emptyImageSearch);
              })}>{tr('清除筛选', 'Clear')}</button>}
            <button disabled={busy}>{tr('筛选图片', 'Filter')}</button>
          </div>
        </form>
        <div className="image-grid">{images.map((item, index) => <figure key={item.id}
          onContextMenu={event => showMenu(event, tr('图片操作', 'Image actions'), galleryMenu(item, index))}
          onKeyDown={event => menuKey(event, tr('图片操作', 'Image actions'), () => galleryMenu(item, index))}>
          <button type="button" className="image-thumb-button" aria-label={tr('放大查看 ', 'Zoom ') + item.name} title={tr('点击放大查看', 'Click to zoom')}
            onClick={() => previewImage(index)}>
            <img loading="lazy" alt={item.name} src={'hugo-media://static/' + encodeURIComponent(item.id)} />
            <span className="image-zoom-badge"><ZoomIn size={14} aria-hidden="true" />{tr('放大', 'Zoom')}</span>
          </button>
          <figcaption><span title={item.name}>{item.name}</span>
            <small className="muted">{item.date && Number.isFinite(Date.parse(item.date))
              ? <time dateTime={item.date}>{imageDateFormat.format(new Date(item.date))}</time> : tr('日期未知', 'Unknown date')}</small>
            <div className="card-actions">
              {galleryTarget === 'friend-avatar' ? (
                <button type="button" className="primary" disabled={busy} onClick={() => useGalleryImage(item)}>{tr('选为友链头像', 'Use as Avatar')}</button>
              ) : post ? <button type="button" disabled={busy} onClick={() => useGalleryImage(item, galleryTarget === 'cover')}>
                {galleryTarget === 'cover' ? tr('设为封面', 'Set Cover') : tr('插入正文', 'Insert')}</button>
                : <button type="button" disabled={busy} onClick={() => void copyText(item.url, tr('已复制图片地址', 'Image URL copied'))}>{tr('复制地址', 'Copy URL')}</button>}
              <button type="button" className="icon-button" disabled={busy} aria-label={tr(item.name + ' 的更多操作', 'More actions for ' + item.name)} title={tr('更多操作', 'More actions')}
                aria-haspopup="menu" onClick={event => showMenu(event, tr('图片操作', 'Image actions'), galleryMenu(item, index), true)}>
                <Ellipsis size={20} aria-hidden="true" /></button>
            </div>
          </figcaption>
        </figure>)}</div>
        {imagesError && <div className="list-error"><p className="error-text" role="alert">{imagesError}</p>
          <button disabled={busy} onClick={() => void run(() => loadImages())}>{tr('重新加载图片', 'Reload Images')}</button></div>}
        {!images.length && !busy && !imagesError && <p className="muted">{tr('没有可显示的图片', 'No images to display')}</p>}
      </section>}

      {root && section === 'themes' && !theme && !busy && message.error && <section className="page">
        <h1>{tr('主题', 'Themes')}</h1><p className="error-text">{message.text}</p>
        <button onClick={() => void run(() => navigate('themes'))}>{tr('重新加载主题', 'Reload Themes')}</button>
      </section>}
      {root && section === 'themes' && theme && (
        <section className="page themes-page">
          <div className="page-heading">
            <div>
              <h1>{tr('主题', 'Themes')}</h1>
              <p className="muted page-subtitle">{tr('管理已安装主题、即时预览效果并配置当前站点外观', 'Manage installed themes, live preview your site, and configure appearance')}</p>
            </div>
            <a href="https://themes.gohugo.io/" onClick={event => {
              event.preventDefault(); void run(() => call('openLink', 'https://themes.gohugo.io/'));
            }}>{tr('Hugo 官方主题库', 'Hugo Themes Directory')} <ExternalLink size={14} aria-hidden="true" /></a>
          </div>

          <div className="themes-workspace">
            <div className="themes-main">
              {theme.active && <div className="panel active-theme-panel">
                <div className="panel-head">
                  <div className="panel-title">
                    <span className="status-pill state-success">{tr('当前使用', 'Active')}</span>
                    <h2 className="active-theme-name">{theme.active}</h2>
                  </div>
                  <div className="actions">
                    <button className="primary" disabled={busy} onClick={() => void run(() => previewTheme(theme.active, true))}>{tr('预览文章', 'Preview Post')}</button>
                    <button disabled={busy} onClick={() => void run(() => previewTheme(theme.active, false))}>{tr('预览首页', 'Preview Home')}</button>
                  </div>
                </div>
              </div>}

              <section className="panel installed-themes-panel">
                <div className="panel-head">
                  <div className="panel-title">
                    <h2>{tr('已安装主题', 'Installed Themes')}</h2>
                    <span className="status-pill state-neutral">{tr(theme.names.length + ' 个', String(theme.names.length))}</span>
                  </div>
                </div>
                {!theme.names.length && <p className="muted">{tr('还没有主题，可在下方离线安装 Kanso 或导入其他主题。', 'Install Kanso offline or import another theme below.')}</p>}
                <div className="theme-grid">{theme.names.map(name => {
                  const active = theme.activeNames.includes(name);
                  return <div className={'theme-card' + (active ? ' is-active' : '')} key={name}
                    onContextMenu={event => showMenu(event, tr('主题操作', 'Theme actions'), themeMenu(name, active))}
                    onKeyDown={event => menuKey(event, tr('主题操作', 'Theme actions'), () => themeMenu(name, active))}>
                    <div className="theme-label">
                      <strong>{name}</strong>
                      <span className={'status-pill ' + (active ? 'state-success' : 'state-neutral')}>{active ? tr('使用中', 'Active') : tr('未启用', 'Inactive')}</span>
                    </div>
                    <div className="card-actions theme-card-actions">
                      <button type="button" className="text-button" disabled={busy}
                        onClick={() => void run(() => previewTheme(name, true))}>{tr('预览文章', 'Preview')}</button>
                      <button type="button" className="icon-button" disabled={busy} aria-label={tr('更多操作', 'More actions')} title={tr('更多操作', 'More actions')} aria-haspopup="menu"
                        onClick={event => showMenu(event, tr('主题操作', 'Theme actions'), themeMenu(name, active), true)}>
                        <Ellipsis size={20} aria-hidden="true" /></button>
                      {!active && <button type="button" disabled={busy} onClick={() => void run(async () => {
                          const repair = await call('activateTheme', name);
                          await loadThemes();
                          notify(repair ? repair + tr('，已启用 ', ' — activated ') + name : tr('已启用 ', 'Activated ') + name);
                        })}>{tr('启用', 'Activate')}</button>}
                    </div>
                  </div>;
                })}</div>
              </section>
            </div>

            <form className="panel theme-settings-panel" onSubmit={event => { event.preventDefault(); void run(async () => {
              await call('saveThemeSettings', theme.settings);
              await loadThemes();
              notify(tr('主题设置已保存', 'Theme settings saved'));
            }); }}>
              <div className="panel-head">
                <div className="panel-title">
                  <h2>{theme.active || tr('站点', 'Site')} {tr('设置', 'Settings')}</h2>
                  <span className={'status-pill ' + (themeSettingsDirty ? 'state-warning' : 'state-neutral')}>
                    {themeSettingsDirty ? tr('有未保存修改', 'Unsaved') : tr('已同步', 'Synced')}
                  </span>
                </div>
              </div>
              <div className="theme-settings-fields">
                <div className="field-grid">
                  {([['title', tr('站点标题', 'Site Title')], ['author', tr('作者', 'Author')]] as const).map(([key, label]) => (
                    <label key={key}>{label}<input disabled={busy} value={theme.settings[key]} onChange={event =>
                      setTheme({ ...theme, settings: { ...theme.settings, [key]: event.target.value } })} /></label>
                  ))}
                  <label className="field-span-2">{tr('站点简介', 'Description')}<input disabled={busy} value={theme.settings.description} onChange={event =>
                    setTheme({ ...theme, settings: { ...theme.settings, description: event.target.value } })} /></label>
                  {theme.active === 'reimu' && <>
                    <div className="field-span-2 theme-media-field">
                      <label>{tr('横幅地址', 'Banner URL')}<input disabled={busy} value={theme.settings.banner} onChange={event =>
                        setTheme({ ...theme, settings: { ...theme.settings, banner: event.target.value } })} /></label>
                      {theme.settings.banner.trim() && <div className="theme-media-thumb banner">
                        <ResolvedImage key={'banner:' + theme.settings.banner} src={theme.settings.banner} alt={tr('横幅预览', 'Banner preview')}
                          fallback={<small className="muted">{tr('无法加载预览', 'Preview unavailable')}</small>} />
                      </div>}
                    </div>
                    <div className="field-span-2 theme-media-field">
                      <label>{tr('头像地址', 'Avatar URL')}<input disabled={busy} value={theme.settings.avatar} onChange={event =>
                        setTheme({ ...theme, settings: { ...theme.settings, avatar: event.target.value } })} /></label>
                      {theme.settings.avatar.trim() && <div className="theme-media-thumb avatar">
                        <ResolvedImage key={'avatar:' + theme.settings.avatar} src={theme.settings.avatar} alt={tr('头像预览', 'Avatar preview')}
                          fallback={<small className="muted">{tr('无法加载预览', 'Preview unavailable')}</small>} />
                      </div>}
                    </div>
                  </>}
                </div>
                {(/^(?:hugo-theme-)?kanso$/i.test(theme.active) || ['reimu', 'PaperMod'].includes(theme.active)) && <div className="setting-group">
                  <span className="field-label">{tr('主题外观', 'Theme Appearance')}</span>
                  {/^(?:hugo-theme-)?kanso$/i.test(theme.active) && <small className="muted">{tr('设置 Kanso 默认外观。访客手动选择的外观优先。', 'Sets the Kanso default. Visitor preferences take priority.')}</small>}
                  <div className="tabs" role="group" aria-label={tr('主题外观', 'Theme appearance')}>
                    {([['auto', tr('自动', 'Auto')], ['false', tr('浅色', 'Light')], ['true', tr('深色', 'Dark')]] as const).map(([value, label]) => (
                      <button key={value} type="button" disabled={busy} aria-pressed={theme.settings.darkMode === value}
                        onClick={() => setTheme({ ...theme, settings: { ...theme.settings, darkMode: value } })}>{label}</button>
                    ))}
                  </div>
                </div>}
              </div>
              <div className="actions panel-footer">
                <button className="primary" disabled={busy || !themeSettingsDirty}>{tr('保存主题设置', 'Save Theme Settings')}</button>
                {themeSettingsDirty && <button type="button" className="text-button" disabled={busy} onClick={() => {
                  setTheme(current => current && savedTheme ? { ...current, settings: { ...savedTheme.settings } } : current);
                }}>{tr('还原修改', 'Revert')}</button>}
              </div>
            </form>
          </div>

          <section className="panel themes-discover-panel">
            <div className="panel-head">
              <div>
                <h2>{tr('主题安装', 'Install Themes')}</h2>
                <p className="muted">{tr('通过任意 Git 仓库或本地文件夹导入主题', 'Import any Hugo theme from a Git repository URL or a local folder')}</p>
              </div>
            </div>
            <div className="theme-install-box">
              {!theme.names.some(name => /^(?:hugo-theme-)?kanso$/i.test(name)) &&
                <button type="button" disabled={busy} onClick={() => void run(async () => {
                  await call('importTheme', 'builtin:kanso');
                  await loadThemes();
                  notify(tr('Kanso 已安装，可在主题列表中预览或启用', 'Kanso installed. Preview or activate it in the theme list.'));
                })}>{tr('安装内置 Kanso', 'Install built-in Kanso')}</button>}
              <form className="inline" onSubmit={event => { event.preventDefault(); void run(async () => {
                if (await call('importTheme', source)) {
                  setSource(''); await loadThemes(); notify(tr('主题已安装', 'Theme installed'));
                }
              }); }}>
                <input aria-label={tr('主题 Git 地址', 'Theme Git URL')} placeholder={tr('输入 HTTPS Git 仓库地址，例如 https://github.com/...', 'Enter HTTPS Git URL, e.g. https://github.com/...')} value={source} onChange={event => setSource(event.target.value)} />
                <button disabled={busy || !source.trim()}>{tr('从 Git 安装', 'Install from Git')}</button>
                <button type="button" disabled={busy} onClick={() => void run(async () => {
                  if (await call('importTheme', '')) { await loadThemes(); notify(tr('主题已安装', 'Theme installed')); }
                })}>{tr('选择文件夹', 'Choose Folder')}</button>
              </form>
            </div>
          </section>
        </section>
      )}

      {root && section === 'git' && <section className="page git-history" aria-busy={busy}>
        <div className="page-heading">
          <h1>{tr('同步', 'Sync')}</h1>
          <div className="tabs" role="group" aria-label={tr('同步视图', 'Sync view')}>
            {Object.entries({ settings: tr('基础配置', 'Settings'), history: tr('Git 记录', 'Git history') })
              .map(([view, label]) => <button type="button" key={view} aria-pressed={syncView === view}
                disabled={busy} onClick={() => {
                  setSyncView(view);
                  localStorage.setItem('sync-view', view);
                  if (view === 'history') void run(() => loadGitHistory());
                }}>{label}</button>)}
          </div>
        </div>
        <div hidden={syncView !== 'settings'}><SyncForm key={root} busy={busy} run={run} notify={notify}
          openBlog={() => { setSettingsTab('blog'); void navigate('settings'); }} /></div>
        {showHistory && <>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void run(async () => {
              const msg = await call('gitPull', undefined);
              await loadGitHistory();
              await refreshPosts();
              notify(msg);
            })}>{tr('拉取远端', 'Pull')}</button>
            <button type="button" disabled={busy} onClick={() => void run(async () => {
              const msg = await call('gitPush', undefined);
              await loadGitHistory();
              notify(msg);
            })}>{tr('推送到远端', 'Push')}</button>
            <button type="button" disabled={busy} onClick={() => void run(() => loadGitHistory())}>{tr('刷新记录', 'Refresh')}</button>
          </div>
        {gitHistoryError && <div className="list-error">
          <p className="error-text" role="alert">{gitHistoryError}</p>
          {/dubious ownership|所有权异常/i.test(gitHistoryError) && <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => {
              await call('gitTrustRepo', undefined);
              await loadGitHistory();
              notify(tr('已将此博客目录添加到 Git 信任列表', 'Added this blog directory to Git safe.directory'));
            })}>{tr('信任此仓库目录', 'Trust Repository')}</button>
          </div>}
        </div>}
        {gitHistory && <>
          <p className="muted">{tr('本地仓库 · ', 'Local repo · ')}{gitHistory.branch || tr('分离 HEAD', 'Detached HEAD')}</p>
          {!gitHistory.commits.length && <p>{tr('这个仓库还没有提交。', 'No commits in this repository yet.')}</p>}
          {gitHistory.commits.length > 0 && <ol className="commit-list" aria-label={tr('最近的 Git 提交', 'Recent Git commits')}>
            {gitHistory.commits.map(commit => <li key={commit.hash}>
              <button className="commit-row" disabled={busy} onClick={() => void run(async () => {
                setGitDetail({ commit, text: await call('gitCommit', commit.hash) });
              })}>
                <strong>{commit.subject || tr('无提交说明', 'No commit message')}</strong>
                <span className="commit-metadata muted"><code>{commit.shortHash}</code> · {commit.author} ·
                  {' '}{new Date(commit.date).toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN')}</span>
              </button>
            </li>)}
          </ol>}
          {gitHistory.nextOffset !== null && <button className="load-commits" disabled={busy}
            onClick={() => void run(() => loadGitHistory(true))}>{tr('加载更多提交', 'Load More Commits')}</button>}
        </>}
        </>}
      </section>}

      {preferences && <section className="page settings-page" hidden={section !== 'settings'}>
        <h1>{tr('设置', 'Settings')}</h1>
        <div className="settings-layout">
          <nav className="settings-nav" aria-label={tr('设置分类', 'Settings sections')}>
            {settingsTabs.map(tab => (
              <button key={tab.id} type="button" className="text-button" aria-current={activeSettingsTab === tab.id ? 'true' : undefined}
                onClick={() => setSettingsTab(tab.id)}>{tab.label}</button>
            ))}
          </nav>
          <div className="settings-content">

        {root && <BlogSettings key={root} call={call} active={section === 'settings'} busy={busy} run={run}
          hidden={activeSettingsTab !== 'blog'}
          confirm={(msg, dialogTitle) => askConfirm(msg, { title: dialogTitle ?? tr('放弃未保存的博客设置？', 'Discard Unsaved Blog Settings?'), confirmLabel: tr('继续操作', 'Continue'), destructive: true })}
          draftRef={siteConfigDirty} onSaved={() => {
            setPermalinkRefresh(current => current + 1);
            notify(tr('博客设置已保存', 'Blog settings saved'));
          }} />}

        <div className="settings-pair" hidden={activeSettingsTab !== 'tools'}>
          <section className="panel settings-card">
            <div className="panel-head">
              <div className="panel-title">
                <h2>{tr('应用外观与语言', 'Appearance & Language')}</h2>
                <span className="status-pill state-neutral">v{APP_VERSION}</span>
              </div>
            </div>
            <div className="setting-group">
              <span className="field-label">{tr('界面语言 / Language', 'Language / 界面语言')}</span>
              <div className="tabs appearance-tabs" role="group" aria-label={tr('界面语言', 'Interface language')}>
                <button type="button" aria-pressed={locale === 'zh'} onClick={() => setLocale('zh')}>
                  <Globe size={15} aria-hidden="true" />简体中文
                </button>
                <button type="button" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>
                  <Globe size={15} aria-hidden="true" />English
                </button>
              </div>
            </div>
            <div className="setting-group">
              <span className="field-label">{tr('界面配色', 'Theme Mode')}</span>
              <div className="tabs appearance-tabs" role="group" aria-label={tr('界面配色', 'Theme mode')}>
                {([
                  ['system', tr('跟随系统', 'System'), Monitor],
                  ['light', tr('浅色', 'Light'), Sun],
                  ['dark', tr('深色', 'Dark'), Moon]
                ] as const).map(([id, label, Icon]) => (
                  <button key={id} type="button" aria-pressed={appearance === id} onClick={() => setAppearance(id)}>
                    <Icon size={16} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>
            </div>
            <p className="muted">{tr('仅控制 Hugo Manager 编辑器界面外观与语言，不影响已发布的博客主题。', 'Controls only the Hugo Manager editor UI and does not alter your published blog.')}</p>
          </section>

          <section className="panel settings-card">
            <div className="panel-head">
              <div className="panel-title">
                <h2>{tr('本地工具', 'Local Tools')}</h2>
                {appSettingsDirty && <span className="status-pill state-warning">{tr('有未保存修改', 'Unsaved')}</span>}
              </div>
              <button type="button" className="text-button" disabled={busy} onClick={() => void run(async () => {
                const versions = await call('checkTools', { hugo: preferences.hugo, git: preferences.git });
                notify(versions.join('\n'));
              })}>{tr('检测本地工具', 'Check Tools')}</button>
            </div>
            <div className="form-stack">
              <div className="hugo-version-card">
                <div className="hugo-version-head">
                  <div className="panel-title">
                    <strong>Hugo Extended</strong>
                    {hugoInfo ? (
                      hugoInfo.installed ? (
                        <>
                          <span className="status-pill state-success">v{hugoInfo.currentVersion || '?'}</span>
                          <span className="status-pill state-neutral">
                            {hugoInfo.source === 'managed' ? tr('托管自动更新', 'Managed')
                              : hugoInfo.source === 'bundled' ? tr('安装包内置', 'Bundled')
                              : hugoInfo.source === 'custom' ? tr('自定义路径', 'Custom')
                              : tr('系统环境', 'System')}
                          </span>
                        </>
                      ) : (
                        <span className="status-pill state-warning">{tr('本机未安装（使用时自动下载）', 'Not installed (auto-downloads on use)')}</span>
                      )
                    ) : (
                      <span className="status-pill state-neutral">{tr('检测中…', 'Detecting…')}</span>
                    )}
                    {hugoInfo?.latestVersion && (
                      <span className={'status-pill ' + (hugoInfo.updateAvailable ? 'state-warning' : 'state-success')}>
                        {hugoInfo.updateAvailable
                          ? tr(`发现新版 v${hugoInfo.latestVersion}`, `Update: v${hugoInfo.latestVersion}`)
                          : tr('已是最新', 'Up to date')}
                      </span>
                    )}
                  </div>
                  <div className="actions">
                    <button type="button" className="compact-secondary-btn" disabled={busy || hugoChecking || hugoUpgrading}
                      onClick={() => void run(checkHugoUpdates)}>
                      <RefreshCw size={14} aria-hidden="true" />
                      {hugoChecking ? tr('检查中…', 'Checking…') : tr('检查更新', 'Check Updates')}
                    </button>
                    <button type="button" className={(!hugoInfo?.installed || hugoInfo?.updateAvailable) ? 'primary compact-primary-btn' : 'compact-secondary-btn'}
                      disabled={busy || hugoChecking || hugoUpgrading}
                      onClick={() => void run(() => upgradeHugoNow(false))}>
                      <Download size={14} aria-hidden="true" />
                      {hugoUpgrading
                        ? tr('正在下载升级…', 'Downloading…')
                        : !hugoInfo?.installed
                          ? tr('立即下载最新版', 'Download Latest')
                          : tr('升级到最新版', 'Upgrade Hugo')}
                    </button>
                  </div>
                </div>
                {hugoInfo?.path && <code className="hugo-version-path">{hugoInfo.path}</code>}
                <small className="muted field-help">
                  {tr(
                    '支持一键升级至 GitHub 最新 Hugo Extended 版本（自动校验 SHA-256）；若本机系统没有 Hugo，预览或发布时也会自动下载最新版。',
                    'Upgrade to the latest Hugo Extended release from GitHub with SHA-256 verification. If missing locally, the latest version is downloaded automatically.'
                  )}
                </small>
              </div>
              <div className="setting-field">
                <label>{tr('Hugo Extended 路径', 'Hugo Extended Path')}
                  <input aria-describedby="hugo-path-help" value={preferences.hugo === 'hugo' ? '' : preferences.hugo} disabled={busy}
                    placeholder={tr('留空自动使用托管最新版或内置 Hugo Extended', 'Leave blank to use managed latest or bundled Hugo Extended')}
                    onChange={event => setPreferences({ ...preferences, hugo: event.target.value })} />
                  <small id="hugo-path-help" className="muted field-help">{tr('留空会优先使用已升级的最新版或内置 Hugo Extended，若缺失则自动下载最新版。', 'Leave blank to use the managed/bundled Hugo Extended, or auto-download the latest release if missing.')}</small>
                </label>
                <div className="actions">
                  <button type="button" disabled={busy} onClick={() => void run(async () => {
                    const hugo = await call('chooseHugo', undefined);
                    if (hugo) setPreferences({ ...preferences, hugo });
                  })}>{tr('选择 Hugo 程序', 'Browse Hugo…')}</button>
                  <button type="button" disabled={busy} onClick={() => setPreferences({ ...preferences, hugo: '' })}>{tr('恢复自动/内置 Hugo', 'Use Managed / Bundled')}</button>
                </div>
              </div>
              <label>{tr('Git 路径', 'Git Path')}
                <input value={preferences.git} disabled={busy} placeholder="git"
                  onChange={event => setPreferences({ ...preferences, git: event.target.value })} />
              </label>
            </div>
            <div className="actions panel-footer">
              <button type="button" className={appSettingsDirty ? 'primary' : undefined} disabled={busy || !appSettingsDirty}
                onClick={() => void run(saveAppSettings)}>{tr('保存应用设置', 'Save App Settings')}</button>
            </div>
          </section>
        </div>

          </div>
        </div>
      </section>}

      <div className="announcements" aria-atomic="true">
        {uploads.length > 0 && <section className="upload-status-stack" aria-label={tr('图片上传队列', 'Image upload queue')}>
          {uploads.map(job => <div key={job.id} className="upload-status">
            <div role="status">
              <strong>{job.done
                ? tr('已添加 ' + job.items.length + ' / ' + job.total + ' 张图片', job.items.length + ' of ' + job.total + ' images added')
                : tr('正在添加站内图片' + ' · ' + job.finished + ' / ' + job.total,
                  'Adding local images' + ' · ' + job.finished + ' / ' + job.total)}</strong>
              {!job.done && <progress value={job.finished} max={job.total} aria-label={tr('上传进度', 'Upload progress')} />}
              {job.unapplied && <p className="muted">{tr('图片已保存，可复制 Markdown 后手动插入。', 'Images were saved. Copy their Markdown to insert them manually.')}</p>}
            </div>
            {job.failures.length > 0 && <details className="error-text">
              <summary>{tr(job.failures.length + ' 张图片失败', job.failures.length + ' failed')}</summary>
              <ul>{job.failures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>
            </details>}
            {job.done && <div className="actions">
              {job.items.length > 0 && <button type="button" className="text-button" onClick={() => void copyText(
                job.unapplied ? job.items.map(imageText).join('\n\n') : job.items.map(image => image.url).join('\n'),
                tr('已复制', 'Copied')
              )}>{job.unapplied ? tr('复制 Markdown', 'Copy Markdown') : tr('复制地址', 'Copy URLs')}</button>}
              <button type="button" className="icon-button" aria-label={tr('关闭上传状态', 'Dismiss upload status')}
                onClick={() => {
                  if (uploadTargets.current.has(job.id)) return;
                  setUploads(current => current.filter(item => item.id !== job.id));
                }}><X size={16} aria-hidden="true" /></button>
            </div>}
          </div>)}
        </section>}
        <div role="status">{(busy || (message.text && !message.error)) && <div className="toast">
          <span>{busy ? tr('正在处理…', 'Working…') : message.text}</span>{!busy && <button className="icon-button" aria-label={tr('关闭消息', 'Dismiss')} title={tr('关闭消息', 'Dismiss')} onClick={() => notify('')}><X size={18} aria-hidden="true" /></button>}
        </div>}</div>
        <div role="alert">{message.error && <div className="toast toast-error">
          <span>{message.text}</span>
          {root && /dubious ownership|所有权异常/i.test(message.text) && <button type="button" className="compact-secondary-btn" disabled={busy}
            onClick={() => void run(async () => {
              await call('gitTrustRepo', undefined);
              notify(tr('已信任此博客 Git 目录，请重试刚才的操作', 'Trusted this Git repository. Please retry your action.'));
            })}>{tr('信任此目录', 'Trust Directory')}</button>}
          <button className="icon-button" aria-label={tr('关闭错误消息', 'Dismiss error')} title={tr('关闭错误消息', 'Dismiss error')} onClick={() => notify('')}><X size={18} aria-hidden="true" /></button>
        </div>}</div>
      </div>
    </main>

    {menu && <ContextMenu menu={menu} close={() => setMenu(undefined)} />}
    {projectPicker && <Modal title={tr('切换博客', 'Switch Blog')} className="project-dialog" close={() => { if (!busy) setProjectPicker(false); }}>
      <SwitchBlogModal
        root={root}
        recentProjects={preferences?.recentProjects ?? []}
        busy={busy}
        errorText={message.error ? message.text : ''}
        onSelectProject={path => void run(() => openProject(path))}
        onRemoveProject={path => void run(() => removeProject(path))}
        onOpenNewProject={() => void run(openProject)}
      />
    </Modal>}

    {linkPicker && post && <Modal title={tr('插入链接', 'Insert Link')} className="link-dialog" close={() => { if (!busy) setLinkPicker(null); }}>
      <LinkPickerModal
        posts={posts}
        currentPostId={post.id}
        initialText={linkPicker.initialText}
        busy={busy}
        resolvePermalink={id => call('postPermalink', id)}
        onInsert={(text, href) => insertLinkMarkdown(text, href)}
        onClose={() => setLinkPicker(null)}
      />
    </Modal>}

    {themeToDelete && <Modal title={tr('删除主题？', 'Delete Theme?')} className="delete-dialog" describedBy={deleteDescription}
      close={() => { if (!busy) setThemeToDelete(''); }}>
      <div className="delete-copy">
        <strong className="delete-title">{themeToDelete}</strong>
        <p id={deleteDescription}>{tr('此主题文件夹将移入系统回收站。同步后，远端才会删除。', 'This theme folder will be moved to the Recycle Bin. Remote removal applies after pushing to Git.')}</p>
        {deleteError && <p className="error-text config-error" role="alert">{deleteError}</p>}
      </div>
      <div className="actions modal-actions">
        <button type="button" data-initial-focus disabled={busy} onClick={() => setThemeToDelete('')}>{tr('取消', 'Cancel')}</button>
        <button type="button" className="destructive" disabled={busy} onClick={() => void run(async () => {
          setDeleteError('');
          try { await call('deleteTheme', themeToDelete); }
          catch (error) { setDeleteError(errorText(error)); return; }
          setThemeToDelete('');
          await loadThemes();
          notify(tr('主题已移入回收站', 'Theme moved to Recycle Bin'));
        })}>{busy ? tr('正在移入回收站…', 'Moving to Recycle Bin…') : tr('删除主题', 'Delete Theme')}</button>
      </div>
    </Modal>}

    {deleteTarget && <Modal title={deleteTarget.isPage ? tr('删除页面？', 'Delete Page?') : deleteTarget.draft ? tr('删除草稿？', 'Delete Draft?') : tr('删除文章？', 'Delete Post?')}
      className="delete-dialog" describedBy={deleteDescription} close={() => { if (!busy) setDeleteTarget(undefined); }}>
      <div className="delete-copy">
        <strong className="delete-title">{deleteTarget.title}</strong>
        <p id={deleteDescription}>{tr('文件将移入系统回收站。', 'The file will be moved to the Recycle Bin. ')}{!deleteTarget.draft && tr('同步后，远端才会删除。', 'Remote removal applies after pushing to Git.')}</p>
        {deleteTarget.unsaved && <p className="error-text">{tr('未保存的修改及本地恢复副本将一并删除。', 'Unsaved edits and any local recovery copy will also be deleted.')}</p>}
        {deleteError && <p className="error-text" role="alert">{deleteError}</p>}
      </div>
      <div className="actions modal-actions">
        <button type="button" data-initial-focus disabled={busy} onClick={() => setDeleteTarget(undefined)}>{tr('取消', 'Cancel')}</button>
        <button type="button" className="destructive" disabled={busy} onClick={() => void run(async () => {
          setDeleteError('');
          try {
            window.clearTimeout(autoSaveTimerRef.current);
            if (autoSavePromiseRef.current) await autoSavePromiseRef.current;
            const deleteVersion = postRef.current?.id === deleteTarget.id ? postRef.current.version : deleteTarget.version;
            if (deleteTarget.isPage) {
              await call('deletePage', { id: deleteTarget.id, version: deleteVersion });
            } else {
              await call('deletePost', { id: deleteTarget.id, version: deleteVersion });
            }
          } catch (error) {
            setDeleteError(errorText(error));
            return;
          }
          clearDraftRecovery(writingStorage(), root, deleteTarget.id);
          const removedId = deleteTarget.id;
          const wasPage = deleteTarget.isPage;
          const wasDraft = deleteTarget.draft;
          setDeleteTarget(undefined);
          setLastArticleId(current => current === removedId ? '' : current);
          if (post?.id === removedId) {
            adopt(null);
            setHideArticleList(false);
            setCompactList(true);
          }
          await refreshPosts();
          notify(wasPage ? tr('页面已移入回收站', 'Page moved to Recycle Bin') : wasDraft ? tr('草稿已移入回收站', 'Draft moved to Recycle Bin') : tr('文章已移入回收站', 'Post moved to Recycle Bin'));
        })}>{busy ? tr('正在移入回收站…', 'Moving…') : deleteTarget.isPage ? tr('删除页面', 'Delete Page') : deleteTarget.draft ? tr('删除草稿', 'Delete Draft') : tr('删除文章', 'Delete Post')}</button>
      </div>
    </Modal>}

    {gitDetail && <Modal title={tr('Git 提交详情', 'Git Commit Details')} className="commit-dialog" close={() => setGitDetail(undefined)}>
      <pre className="diff" tabIndex={0} aria-label={tr('提交 ' + gitDetail.commit.shortHash + ' 的文件和内容差异', 'Diff for commit ' + gitDetail.commit.shortHash)}>{gitDetail.text}</pre>
    </Modal>}

    {showGuide && <Modal title={tr('Markdown 使用指引', 'Markdown Guide')} close={() => setShowGuide(false)}>
      <PreviewBody body={guide.replace(/^# Markdown 使用指引\s*/, '')} />
    </Modal>}

    {creation && <Modal title={tr('新建文章', 'New Post')} close={() => { if (!busy) setCreation(false); }}>
      <form className="form-stack" onSubmit={event => { event.preventDefault(); void run(async () => {
        if (!(await canLeavePost(tr('新建文章？', 'New Post?'), tr('继续新建', 'Create')))) return;
        adopt(await call('createPost', { title, slug }));
        setViewMode('edit');
        setHideWritingArea(false);
        setCreation(false); setFilter('all'); setSearch(''); setTag(''); setYear(''); setMonth(''); setCompactList(false); await refreshPosts();
      }); }}>
        <label>{tr('标题（必填）', 'Title (Required)')}<input autoFocus required value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>{tr('文件名（必填）', 'Slug / Filename (Required)')}<input required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="my-new-post" value={slug}
          onChange={event => setSlug(event.target.value)} /></label>
        <div className="actions modal-actions"><button type="button" disabled={busy} onClick={() => setCreation(false)}>{tr('取消', 'Cancel')}</button>
          <button className="primary" disabled={busy}>{tr('创建草稿', 'Create Draft')}</button></div>
      </form>
      {message.text && <p role="alert" className={message.error ? 'error-text' : 'muted'}>{message.text}</p>}
    </Modal>}

    {lightboxIndex !== null && images[lightboxIndex] && (() => {
      const currentImage = images[lightboxIndex];
      const previewSrc = 'hugo-media://static/' + encodeURIComponent(currentImage.id);
      return <Modal title={currentImage.name} className="lightbox-dialog" close={() => setLightboxIndex(null)}>
        <div className="lightbox-toolbar">
          <div className="lightbox-meta">
            <span className="status-pill state-neutral">{lightboxIndex + 1} / {images.length}</span>
            <small className="muted">{currentImage.date && Number.isFinite(Date.parse(currentImage.date))
              ? imageDateFormat.format(new Date(currentImage.date)) : tr('日期未知', 'Unknown date')}</small>
            <code className="lightbox-url">{currentImage.url}</code>
          </div>
          <div className="actions">
            {images.length > 1 && <>
              <button type="button" className="icon-button" title={tr('上一张（←）', 'Previous (←)')} aria-label={tr('上一张', 'Previous')}
                onClick={() => { setLightboxIndex((lightboxIndex - 1 + images.length) % images.length); setLightboxZoom(100); }}>
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button type="button" className="icon-button" title={tr('下一张（→）', 'Next (→)')} aria-label={tr('下一张', 'Next')}
                onClick={() => { setLightboxIndex((lightboxIndex + 1) % images.length); setLightboxZoom(100); }}>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </>}
            <button type="button" className="icon-button" title={tr('缩小（-）', 'Zoom out (-)')} aria-label={tr('缩小', 'Zoom out')} disabled={lightboxZoom <= 50}
              onClick={() => setLightboxZoom(value => Math.max(50, value - 25))}>
              <ZoomOut size={18} aria-hidden="true" />
            </button>
            <button type="button" className="text-button lightbox-zoom-reset" title={tr('点击重置缩放（0）', 'Reset zoom (0)')}
              onClick={() => setLightboxZoom(100)}>{lightboxZoom}%</button>
            <button type="button" className="icon-button" title={tr('放大（+）', 'Zoom in (+)')} aria-label={tr('放大', 'Zoom in')} disabled={lightboxZoom >= 300}
              onClick={() => setLightboxZoom(value => Math.min(300, value + 25))}>
              <ZoomIn size={18} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => void run(async () => {
              await navigator.clipboard.writeText(currentImage.url);
              notify(tr('已复制图片地址', 'Image URL copied'));
            })}><Copy size={15} aria-hidden="true" />{tr('复制地址', 'Copy URL')}</button>
            {galleryTarget === 'friend-avatar' ? (
              <button type="button" className="primary" onClick={() => useGalleryImage(currentImage)}>{tr('选为友链头像', 'Use as Avatar')}</button>
            ) : post && <>
              <button type="button" className={galleryTarget === 'cover' ? 'primary' : undefined}
                onClick={() => useGalleryImage(currentImage, true)}>{tr('设为封面', 'Set Cover')}</button>
              <button type="button" className={galleryTarget === 'cover' ? undefined : 'primary'}
                onClick={() => useGalleryImage(currentImage)}>{tr('插入正文', 'Insert')}</button>
            </>}
          </div>
        </div>
        <div className="lightbox-stage">
          <img src={previewSrc} alt={currentImage.name}
            title={tr('点击切换放大 / 原始比例', 'Click to toggle zoom')}
            className={lightboxZoom > 100 ? 'is-zoomed' : ''}
            style={{ width: lightboxZoom === 100 ? undefined : lightboxZoom + '%', maxWidth: lightboxZoom === 100 ? '100%' : 'none' }}
            onClick={() => setLightboxZoom(value => value === 100 ? 175 : 100)} />
        </div>
      </Modal>;
    })()}

    {confirmDialog && <Modal title={confirmDialog.title} className="delete-dialog confirm-dialog"
      describedBy={confirmDescription} close={() => closeConfirm(false)}>
      <div className="delete-copy">
        <p id={confirmDescription}>{confirmDialog.message}</p>
      </div>
      <div className="actions modal-actions">
        <button type="button" data-initial-focus onClick={() => closeConfirm(false)}>{confirmDialog.cancelLabel}</button>
        <button type="button" className={confirmDialog.destructive ? 'destructive' : 'primary'}
          onClick={() => closeConfirm(true)}>{confirmDialog.confirmLabel}</button>
      </div>
    </Modal>}

    {seoOpen && post && <Modal title={tr('SEO 评分与建议', 'SEO Score and Suggestions')} close={() => setSeoOpen(false)}>
      <SeoReport post={post} siteUrl={permalink} />
    </Modal>}

    {publishOpen && git && <Modal title={tr('同步', 'Sync')} close={() => { if (!busy) setPublishOpen(false); }}>
      <div className="form-stack publish-form">
        <div className="git-sync-bar">
          <div className="git-sync-meta">
            <strong>{git.branch}</strong>
            <span className="muted">→ {git.upstream || (git.remote ? git.remote + '/' + git.branch + tr('（未关联上游）', ' (no upstream)') : tr('未配置远端仓库', 'No remote configured'))}</span>
            {Boolean(git.behind) && <span className="status-pill state-warning">{tr(`落后 ${git.behind} 个提交`, `${git.behind} behind`)}</span>}
            {Boolean(git.ahead) && <span className="status-pill state-neutral">{tr(`领先 ${git.ahead} 个提交`, `${git.ahead} ahead`)}</span>}
            {git.upstream && !git.ahead && !git.behind && <span className="status-pill state-success">{tr('已同步', 'Up to date')}</span>}
          </div>
          <div className="actions">
            {Boolean(git.upstream) && <button type="button" className="compact-secondary-btn" disabled={busy} onClick={() => void run(async () => {
              const msg = await call('gitPull', undefined);
              const nextStatus = await call('gitStatus', undefined);
              setGit(nextStatus);
              setReview(undefined);
              setSelection(nextStatus.suggested);
              await refreshPosts();
              notify(msg);
            })}>{tr('拉取远端', 'Pull')}</button>}
            {(Boolean(git.ahead) || (!git.upstream && Boolean(git.remote))) && !git.behind && (
              <button type="button" className="compact-secondary-btn" disabled={busy} onClick={() => void run(async () => {
                const msg = await call('gitPush', undefined);
                const nextStatus = await call('gitStatus', undefined);
                setGit(nextStatus);
                setSaved(current => current && ({ ...current }));
                notify(msg);
              })}>{git.upstream ? tr('直接推送', 'Push Now') : tr('关联并推送', 'Set Upstream & Push')}</button>
            )}
            <button type="button" className="icon-button compact-icon" disabled={busy} title={tr('刷新 Git 状态', 'Refresh Git status')} aria-label={tr('刷新 Git 状态', 'Refresh Git status')}
              onClick={() => void run(async () => {
                const nextStatus = await call('gitStatus', undefined);
                setGit(nextStatus);
                setReview(undefined);
                setSelection(nextStatus.suggested);
              })}><RefreshCw size={15} aria-hidden="true" /></button>
          </div>
        </div>
        {git.pending ? <>
          <p>{tr('检测到待推送的本地提交 ', 'Pending local commit waiting to push: ')}<code>{git.pending.slice(0, 10)}</code></p>
          <div className="actions modal-actions">
            <button type="button" disabled={busy} onClick={() => void run(async () => {
              await call('clearPendingPush', undefined);
              const nextStatus = await call('gitStatus', undefined);
              setGit(nextStatus);
              setSelection(nextStatus.suggested);
              notify(tr('已清除待推送标记', 'Cleared pending push state'));
            })}>{tr('清除待推送标记', 'Clear Pending State')}</button>
            <button className="primary" disabled={busy} onClick={() => void run(async () => {
              await call('retryPush', undefined); setSaved(current => current && ({ ...current })); setPublishOpen(false); notify(tr('已推送到 ', 'Pushed to ') + (git.upstream || git.remote || tr('远端', 'remote')));
            })}>{tr('重试推送', 'Retry Push')}</button>
          </div>
        </> : review ? <>
          <label>{tr('提交说明', 'Commit Message')}<input value={commitMessage} disabled={busy} onChange={event => setCommitMessage(event.target.value)} /></label>
          <pre className="diff" tabIndex={0}>{review.diff}</pre>
          <div className="actions modal-actions"><button disabled={busy} onClick={() => setReview(undefined)}>{tr('返回选择', 'Back')}</button>
            <button className="primary" disabled={busy || !commitMessage.trim()} onClick={() => void run(async () => {
              try {
                await call('publish', { ticket: review.ticket, message: commitMessage });
                setSaved(current => current && ({ ...current }));
                setPublishOpen(false); notify(tr('已推送到 ', 'Pushed to ') + (git.upstream || git.remote || tr('远端', 'remote')));
              } catch (error) {
                setGit(await call('gitStatus', undefined).catch(() => git));
                throw error;
              }
            })}>{busy ? tr('正在构建或推送…', 'Building & Pushing…') : tr('构建并推送', 'Build & Push')}</button></div>
        </> : <>
          {git.files.length > 0 && <div className="publish-selection">
            <p className="muted" role="status">{tr(`已选 ${selection.length} 项 · 共检测到 ${git.files.length} 项变更`, `Selected ${selection.length} of ${git.files.length} changed files`)}</p>
            <button type="button" disabled={busy || (selection.length === git.suggested.length && git.suggested.every(path => selection.includes(path)))}
              onClick={() => setSelection(git.suggested)}>{tr('恢复自动选择', 'Reset Selection')}</button>
          </div>}
          <div className="git-files">{git.files.length ? (() => {
            const matched = new Set<string>();
            const sections: { label: string; files: GitFile[] }[] = gitFileGroups.map(([label, pattern]) => {
              const files = git.files.filter(file => pattern.test(file.path));
              for (const f of files) matched.add(f.path);
              return { label, files };
            });
            const others = git.files.filter(file => !matched.has(file.path));
            if (others.length) sections.push({ label: tr('其他站点文件', 'Other Files'), files: others });
            return sections.filter(s => s.files.length > 0).map(({ label, files }) => (
              <fieldset key={label} className="publish-group">
                <legend>{label} · {files.length}</legend>
                {files.map(file => <label key={file.path} className="checkbox publish-file">
                  <input type="checkbox" disabled={!file.eligible || busy} checked={selection.includes(file.path)} onChange={event =>
                    setSelection(event.target.checked ? [...selection, file.path] : selection.filter(path => path !== file.path))} />
                  <span className="publish-file-name"><span>{file.path}</span>
                    {file.reason && <small className={file.eligible ? 'muted' : 'error-text'}>{gitReasonLabels[file.reason]}</small>}
                  </span>
                  <span className={'publish-change' + (file.change === 'conflict' ? ' error-text' : '')}>{gitChangeLabels[file.change]}</span>
                </label>)}
              </fieldset>
            ));
          })() : <p className="muted">{tr('没有可提交的改动', 'No changes to commit')}</p>}</div>
        <div className="actions modal-actions"><button disabled={busy} onClick={() => setPublishOpen(false)}>{tr('取消', 'Cancel')}</button>
            <button className="primary" disabled={busy || !selection.length} onClick={() => void run(async () =>
              setReview(await call('review', selection)))}>{tr('查看差异', 'Review Diff')}</button></div>
        </>}
        {message.text && <p role="alert" className={message.error ? 'error-text' : 'muted'}>{message.text}</p>}
      </div>
    </Modal>}
  </div></I18nContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<App />);
