export interface Fields {
  title: string;
  date: string;
  lastmod?: string;
  tags: string[];
  categories: string[];
  cover: string;
  url?: string;
  description?: string;
  draft: boolean;
}

export interface PostSummary {
  id: string;
  fields: Fields;
  problem?: string;
}

export interface Post extends PostSummary {
  body: string;
  version: string;
}

export interface ImageItem {
  id: string;
  name: string;
  url: string;
  date: string;
}

export interface ImageSearch {
  search: string;
  from: string;
  to: string;
  sort: 'newest' | 'oldest';
}

export interface GitFile {
  path: string;
  status: string;
  change: 'added' | 'modified' | 'deleted' | 'conflict';
  eligible: boolean;
  reason?: 'draft' | 'conflict' | 'unreadable' | 'unreferenced';
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitHistory {
  branch: string;
  head: string;
  commits: GitCommit[];
  nextOffset: number | null;
}

export interface GitStatus {
  branch: string;
  upstream: string;
  remote?: string;
  ahead?: number;
  behind?: number;
  files: GitFile[];
  suggested: string[];
  pending: string;
}

export interface SiteSettings {
  title: string;
  description: string;
  author: string;
  banner: string;
  avatar: string;
  darkMode: string;
}

export interface BlogFields {
  baseURL: string;
  title: string;
  copyright: string;
  author: string | null;
  description: string | null;
  reimuCopyright: string | null;
}

export interface BlogConfig {
  icon?: string;
  version: string;
  toml: string;
  params: string;
  fields: BlogFields | null;
  issue: string;
}

export type BlogConfigEdit =
  | { mode: 'common'; version: string; values: BlogFields; iconPng?: Uint8Array }
  | { mode: 'toml' | 'params'; version: string; source: string };

export type SpecialPage = 'about' | 'friends' | 'archives';

export interface FriendEntry {
  index: number | null;
  name: string;
  url: string;
  desc: string;
  image: string;
  tag?: string;
}

export interface FriendList {
  version: string;
  entries: FriendEntry[];
}

export type HugoSource = 'custom' | 'managed' | 'bundled' | 'system' | 'missing';

export interface HugoVersionInfo {
  installed: boolean;
  currentVersion: string;
  rawVersion: string;
  source: HugoSource;
  path: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkError?: string;
}

export interface HugoInstallResult {
  version: string;
  path: string;
  rawVersion: string;
  upgraded: boolean;
}

export interface SyncSettings {
  local: string;
  url: string;
  branch: string;
  name: string;
  email: string;
  proxy: string;
}

export type SyncInput = SyncSettings & { useToken: boolean; token?: string };

export interface Actions {
  syncSettings: { in: undefined; out: SyncSettings & { hasToken: boolean; hasHelper: boolean } };
  forgetGitHubToken: { in: undefined; out: void };
  saveSync: { in: SyncInput; out: void };
  testSync: { in: SyncInput; out: boolean };
  settings: { in: undefined; out: { root: string; hugo: string; git: string; recentProjects: string[]; startupNotice?: string } };
  saveSettings: { in: { hugo: string; git: string }; out: void };
  chooseHugo: { in: undefined; out: string };
  openLink: { in: string; out: void };
  createPage: { in: SpecialPage; out: Post };
  deletePage: { in: { id: string; version: string }; out: void };
  getFriends: { in: undefined; out: FriendList };
  saveFriends: { in: FriendList; out: FriendList };
  openProject: { in: string | undefined; out: string };
  checkBuildDrafts: { in: undefined; out: boolean };
  fixBuildDrafts: { in: undefined; out: void };
  forceClose: { in: undefined; out: void };
  removeRecentProject: { in: string; out: string };
  siteConfig: { in: undefined; out: BlogConfig };
  saveSiteConfig: { in: BlogConfigEdit; out: BlogConfig };
  checkTools: { in: { hugo: string; git: string }; out: string[] };
  hugoInfo: { in: { checkLatest?: boolean } | undefined; out: HugoVersionInfo };
  upgradeHugo: { in: { force?: boolean } | undefined; out: HugoInstallResult };
  posts: { in: undefined; out: PostSummary[] };
  postPublished: { in: string; out: boolean };
  readPost: { in: string; out: Post };
  createPost: { in: { title: string; slug: string }; out: Post };
  savePost: { in: Post; out: Post };
  renamePost: { in: { id: string; name: string; version: string }; out: Post };
  postPermalink: { in: string; out: string };
  postPermalinks: { in: undefined; out: Record<string, string> };
  deletePost: { in: { id: string; version: string }; out: void };
  images: { in: ImageSearch; out: ImageItem[] };
  chooseImages: { in: { single: boolean } | undefined; out: { name: string; selectionId: string }[] };
  readSelectedImage: { in: string; out: Uint8Array };
  addImage: { in: { root: string } & ({ bytes: Uint8Array } | { selectionId: string }); out: ImageItem };
  deleteImage: { in: ImageItem; out: boolean };
  themes: { in: undefined; out: { active: string; activeNames: string[]; names: string[]; settings: SiteSettings } };
  preview: { in: { theme: string; article?: string }; out: string };
  activateTheme: { in: string; out: string };
  importTheme: { in: string; out: boolean };
  deleteTheme: { in: string; out: void };
  saveThemeSettings: { in: SiteSettings; out: void };
  gitHistory: { in: { head: string; offset: number }; out: GitHistory };
  gitCommit: { in: string; out: string };
  gitStatus: { in: undefined; out: GitStatus };
  gitPull: { in: undefined; out: string };
  gitPush: { in: undefined; out: string };
  gitTrustRepo: { in: undefined; out: void };
  clearPendingPush: { in: undefined; out: void };
  review: { in: string[]; out: { diff: string; ticket: string } };
  publish: { in: { ticket: string; message: string }; out: string };
  retryPush: { in: undefined; out: string };
}

export type API = <K extends keyof Actions>(action: K, value: Actions[K]['in']) => Promise<Actions[K]['out']>;
