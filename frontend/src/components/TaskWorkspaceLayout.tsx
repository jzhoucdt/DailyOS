import { useI18n } from '../i18n';
import { ListChecks } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';

type TaskWorkspaceViewport = 'mobile' | 'overlay' | 'docked';

const mobileQuery = '(width < 768px)';
const dockedQuery = '(width >= 1280px)';

function getViewport(): TaskWorkspaceViewport {
  if (window.matchMedia?.(mobileQuery).matches ?? window.innerWidth < 768) return 'mobile';
  return (window.matchMedia?.(dockedQuery).matches ?? window.innerWidth >= 1280) ? 'docked' : 'overlay';
}

function subscribeViewport(onChange: () => void) {
  const queries = [window.matchMedia?.(mobileQuery), window.matchMedia?.(dockedQuery)];
  queries.forEach((query) => query?.addEventListener('change', onChange));
  window.addEventListener('resize', onChange);
  return () => {
    queries.forEach((query) => query?.removeEventListener('change', onChange));
    window.removeEventListener('resize', onChange);
  };
}

export function useTaskWorkspaceViewport() {
  return useSyncExternalStore(subscribeViewport, getViewport, () => 'overlay' as const);
}

interface Props {
  viewport: TaskWorkspaceViewport;
  selectedTaskId: string | null;
  detail: ReactNode;
  children: ReactNode;
}

export function TaskWorkspaceLayout({ viewport, selectedTaskId, detail, children }: Props) {
  const { t } = useI18n();
  const docked = viewport === 'docked';
  return (
    <div className={`task-workspace${docked ? ' task-workspace-docked' : ''}`}>
      <div className="task-workspace-list">{children}</div>
      {docked ? (
        <aside aria-label={t('tasks.details')} className="relative min-h-0 min-w-0 overflow-hidden border-l border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)]">
          {!selectedTaskId && (
            <div className="absolute inset-0">
              <div className="mx-5 mt-6 rounded-lg border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-6 text-center">
                <ListChecks aria-hidden="true" className="mx-auto mb-3 size-5 text-[color:var(--text-muted)]" />
                <p className="text-sm font-medium text-[color:var(--text-primary)]">{t('tasks.selectTask')}</p>
                <p className="mt-1 text-xs text-[color:var(--text-secondary)]">{t('tasks.detailsDescription')}</p>
              </div>
            </div>
          )}
          {detail}
        </aside>
      ) : detail}
    </div>
  );
}
