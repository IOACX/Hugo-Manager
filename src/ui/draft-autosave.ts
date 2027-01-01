import type { Post, PostSummary } from '../contracts.ts';
import { hasPostChanges } from './draft-recovery.ts';

export const AUTOSAVE_DEBOUNCE_MS = 1000;

export type AutoSaveBlockReason =
  | 'clean'
  | 'not-draft'
  | 'recovery-pending'
  | 'recovery-restored'
  | 'empty-title'
  | 'invalid-url';

export type AutoSaveEligibility =
  | { eligible: true }
  | { eligible: false; reason: AutoSaveBlockReason };

export type AutoSaveStatus =
  | { phase: 'idle' }
  | { phase: 'saving' }
  | { phase: 'saved'; savedAt: number }
  | { phase: 'error'; message: string; version: string; conflict: boolean };

export function checkDraftAutoSave(
  post: Post | null,
  saved: Post | null,
  options: { hasRecovery: boolean; heldPostId: string }
): AutoSaveEligibility {
  if (!post || !saved || post.id !== saved.id) return { eligible: false, reason: 'clean' };
  if (!hasPostChanges(post, saved)) return { eligible: false, reason: 'clean' };
  if (options.hasRecovery) return { eligible: false, reason: 'recovery-pending' };
  if (!post.fields.draft || !saved.fields.draft) return { eligible: false, reason: 'not-draft' };
  if (options.heldPostId === post.id) return { eligible: false, reason: 'recovery-restored' };
  if (!post.fields.title.trim() && saved.fields.title.trim()) {
    return { eligible: false, reason: 'empty-title' };
  }
  if (post.fields.url !== undefined && post.fields.url !== saved.fields.url) {
    const trimmed = post.fields.url.trim();
    if (trimmed && (!/^\/(?!\/)/.test(trimmed) || /[\\\u0000-\u0020#]/.test(trimmed))) {
      return { eligible: false, reason: 'invalid-url' };
    }
  }
  return { eligible: true };
}

export function mergeAutoSavedPost(current: Post | null, submitted: Post, savedResult: Post): Post | null {
  if (!current || current.id !== savedResult.id || current.version !== submitted.version) {
    return current;
  }
  if (!hasPostChanges(current, submitted)) return savedResult;
  return { ...current, version: savedResult.version };
}

export function updatePostSummaryList(list: PostSummary[], savedResult: Post): PostSummary[] {
  const index = list.findIndex(item => item.id === savedResult.id);
  if (index < 0) return list;
  const existing = list[index];
  if (!existing.problem && JSON.stringify(existing.fields) === JSON.stringify(savedResult.fields)) {
    return list;
  }
  const next = list.slice();
  next[index] = { id: savedResult.id, fields: savedResult.fields };
  if (existing.fields.date !== savedResult.fields.date) {
    next.sort((a, b) => b.fields.date.localeCompare(a.fields.date) || a.id.localeCompare(b.id));
  }
  return next;
}

export function isConflictError(message: string): boolean {
  return /外部修改/.test(message);
}
