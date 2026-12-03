import { useReducedMotion } from 'motion/react';
import { createContext, useCallback, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useI18n } from '../i18n';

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

/** Lets the docked detail panel report that its exit animation finished, so the column can collapse afterwards. */
export const DockedDetailExitContext = createContext<(() => void) | undefined>(undefined);

export function TaskWorkspaceLayout({ viewport, selectedTaskId, detail, children }: Props) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const docked = viewport === 'docked';
  const hasSelection = selectedTaskId !== null;
  // Keep the docked column while the panel animates out, then hand the full width back to the list.
  const [panelMounted, setPanelMounted] = useState(hasSelection);
  const keepForExit = docked && !reducedMotion;
  if (hasSelection ? !panelMounted : panelMounted && !keepForExit) setPanelMounted(hasSelection);
  const showPanel = docked && (hasSelection || panelMounted);
  const collapse = useCallback(() => setPanelMounted(false), []);

  return (
    <div className={`task-workspace${showPanel ? ' task-workspace-docked' : ''}`}>
      <div className="task-workspace-list">{children}</div>
      {docked ? showPanel && (
        <aside aria-label={t('tasks.details')} className="relative min-h-0 min-w-0 overflow-hidden border-l border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)]">
          <DockedDetailExitContext.Provider value={collapse}>{detail}</DockedDetailExitContext.Provider>
        </aside>
      ) : detail}
    </div>
  );
}
