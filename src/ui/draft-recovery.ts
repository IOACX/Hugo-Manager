import type { Post } from '../contracts.ts';
import { normalizeWorkspaceRoot } from './writing-workspace.ts';

export interface DraftRecovery {
  post: Post;
  savedAt: number;
}

function recoveryKey(root: string, id: string) {
  return 'writing-recovery:' + JSON.stringify([normalizeWorkspaceRoot(root), id]);
}

export function hasPostChanges(post: Post, disk: Post) {
  return post.body !== disk.body || JSON.stringify(post.fields) !== JSON.stringify(disk.fields);
}

export function loadDraftRecovery(storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined, root: string, disk: Post) {
  try {
    const key = recoveryKey(root, disk.id);
    const entry: DraftRecovery | null = JSON.parse(storage?.getItem(key) ?? 'null');
    if (!entry || !Number.isFinite(entry.savedAt) || entry.post?.id !== disk.id) return;
    const { body, version, fields } = entry.post;
    if (typeof body !== 'string' || typeof version !== 'string' || !fields ||
      typeof fields.title !== 'string' || typeof fields.date !== 'string' || typeof fields.cover !== 'string' ||
      typeof fields.draft !== 'boolean' || !Array.isArray(fields.tags) || !Array.isArray(fields.categories)) return;
    if (fields.lastmod === undefined && disk.fields.lastmod !== undefined) fields.lastmod = disk.fields.lastmod;
    if (fields.lastmod !== undefined && typeof fields.lastmod !== 'string') return;
    if (hasPostChanges(entry.post, disk)) return entry;
    storage?.removeItem(key);
  } catch { return undefined; }
}

export function saveDraftRecovery(storage: Pick<Storage, 'setItem'> | undefined, root: string, post: Post) {
  if (!storage) return false;
  try {
    storage.setItem(recoveryKey(root, post.id), JSON.stringify({ post, savedAt: Date.now() }));
    return true;
  } catch { return false; }
}

export function clearDraftRecovery(storage: Pick<Storage, 'removeItem'> | undefined, root: string, id: string) {
  if (!storage) return false;
  try {
    storage.removeItem(recoveryKey(root, id));
    return true;
  } catch { return false; }
}
