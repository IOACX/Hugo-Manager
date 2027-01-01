import { Check, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useI18n } from './i18n.ts';

export function SwitchBlogModal({
  root,
  recentProjects,
  busy,
  errorText,
  onSelectProject,
  onRemoveProject,
  onOpenNewProject
}: {
  root: string;
  recentProjects: string[];
  busy: boolean;
  errorText: string;
  onSelectProject: (path: string) => void;
  onRemoveProject: (path: string) => void;
  onOpenNewProject: () => void;
}) {
  const { tr } = useI18n();

  return (
    <div className="form-stack">
      <p className="muted project-dialog-lead">
        {tr(
          '在已关联的 Hugo 博客之间快速切换，或移除不再需要的关联记录（不会删除本地文件夹）。',
          'Switch between linked Hugo blogs or unlink ones you no longer need (local folders are never deleted).'
        )}
      </p>

      {recentProjects.length > 0 ? (
        <ul className="recent-projects" aria-label={tr('最近博客', 'Recent blogs')}>
          {recentProjects.map(path => {
            const name = path.split(/[\\/]/).filter(Boolean).at(-1) || path;
            const active = Boolean(root && path === root);
            return (
              <li key={path} className={'recent-project-row' + (active ? ' is-active' : '')}>
                <button
                  type="button"
                  className="recent-project-main"
                  disabled={busy || active}
                  title={path}
                  onClick={() => onSelectProject(path)}
                >
                  <span className="recent-project-icon" aria-hidden="true">
                    {active ? <Check size={18} /> : <FolderOpen size={18} />}
                  </span>
                  <span className="recent-project-info">
                    <span className="recent-project-title-row">
                      <strong>{name}</strong>
                      {active && <span className="status-pill state-success">{tr('使用中', 'Active')}</span>}
                    </span>
                    <span className="recent-project-path">{path}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-button compact-icon danger recent-project-remove"
                  disabled={busy}
                  title={tr('移除此博客关联（不会删除本地文件夹）', 'Unlink this blog (local folder will not be deleted)')}
                  aria-label={tr('移除博客关联 ' + name, 'Unlink blog ' + name)}
                  onClick={() => onRemoveProject(path)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="project-empty-state">
          <div className="recent-project-icon" aria-hidden="true"><FolderOpen size={18} /></div>
          <strong>{tr('还没有关联的博客目录', 'No Linked Blogs Yet')}</strong>
          <p className="muted">
            {tr('点击下方按钮选择已有 Hugo 站点目录，或选择空文件夹自动初始化新博客。', 'Choose an existing Hugo site folder or an empty folder to initialize a new blog.')}
          </p>
        </div>
      )}

      {errorText && <p className="error-text config-error" role="alert">{errorText}</p>}

      <div className="project-dialog-footer">
        <small className="muted">
          {recentProjects.length > 0
            ? tr(`已关联 ${recentProjects.length} 个博客`, `${recentProjects.length} linked blog${recentProjects.length > 1 ? 's' : ''}`)
            : tr('支持同时管理多个本地博客', 'Manage multiple local Hugo blogs')}
        </small>
        <button type="button" className="primary" disabled={busy} onClick={onOpenNewProject}>
          <Plus size={16} aria-hidden="true" />{tr('打开或新建博客', 'Open or Create Blog')}
        </button>
      </div>
    </div>
  );
}
