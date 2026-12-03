import { useI18n } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, Plus, RotateCcw, Settings2, Undo2, X } from 'lucide-react';
import { useFlipList } from '../lib/useFlipList';
import type { CustomList, FocusLog, Habit, Task } from '../types';
import type { HabitCheckin, StatsWidgetConfig, StatsWidgetType } from '../types/domain';
import { BarWidget, DonutWidget, HeatmapWidget, KpiWidget } from '../features/stats/StatsWidgets';
import { StatsWidgetEditor } from '../features/stats/StatsWidgetEditor';
import {
  TYPE_LABEL, defaultCanvas, loadLocalCanvas, newWidget, normalizeCanvas, saveLocalCanvas, widgetTitle, type StatsContext,
} from '../features/stats/statsCanvas';

interface StatsViewProps {
  tasks: Task[];
  habits: Habit[];
  focusLogs: FocusLog[];
  customLists: CustomList[];
  checkins: HabitCheckin[];
  now: Date;
  isMobile?: boolean;
  /** Canvas synced through user_preferences.prefs_json.statsCanvas. */
  savedCanvas?: StatsWidgetConfig[];
  onSaveCanvas?: (canvas: StatsWidgetConfig[]) => void;
}

const toolBtn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-all active:scale-[0.97] whitespace-nowrap';
const iconBtn = 'p-1.5 rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-30 disabled:pointer-events-none transition-colors';

export const StatsView: React.FC<StatsViewProps> = ({
  tasks, habits, focusLogs, customLists, checkins, now, isMobile = false, savedCanvas, onSaveCanvas,
}) => {
  const { t } = useI18n();
  const [canvas, setCanvas] = useState<StatsWidgetConfig[]>(() => loadLocalCanvas() ?? normalizeCanvas(savedCanvas) ?? defaultCanvas());
  const [editing, setEditing] = useState(false);
  const [editor, setEditor] = useState<StatsWidgetConfig | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const ctx: StatsContext = { tasks, habits, focusLogs, customLists, checkins, now };

  // Adopt canvas changes arriving from another device.
  const syncedKey = JSON.stringify(savedCanvas ?? null);
  useEffect(() => {
    const remote = normalizeCanvas(savedCanvas);
    if (!remote) return;
    setCanvas((current) => {
      if (JSON.stringify(remote) === JSON.stringify(current)) return current;
      saveLocalCanvas(remote);
      return remote;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncedKey]);

  // Undo history: snapshots of the canvas taken before every mutating action (max 30).
  const [history, setHistory] = useState<StatsWidgetConfig[][]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const showToast = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1800);
  };
  const persist = (next: StatsWidgetConfig[]) => {
    setCanvas(next);
    saveLocalCanvas(next);
    onSaveCanvas?.(next);
  };
  const pushHistory = (snapshot: StatsWidgetConfig[]) => setHistory((items) => [...items.slice(-29), snapshot]);
  const commit = (next: StatsWidgetConfig[]) => {
    pushHistory(canvas);
    persist(next);
  };
  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((items) => items.slice(0, -1));
    persist(previous);
    showToast(t('views.stats.undoToast'));
  };
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); window.clearTimeout(toastTimer.current); };
  }, []);
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= canvas.length) return;
    const next = [...canvas];
    [next[index], next[target]] = [next[target]!, next[index]!];
    commit(next);
  };
  const remove = (id: string) => commit(canvas.filter((widget) => widget.id !== id));
  const save = (widget: StatsWidgetConfig) => commit(canvas.some((item) => item.id === widget.id)
    ? canvas.map((item) => (item.id === widget.id ? widget : item)) : [...canvas, widget]);
  const add = (type: StatsWidgetType) => { setAddOpen(false); setEditor(newWidget(type)); };

  // Drag-and-drop live reorder (Edit Canvas mode only): cards re-order on dragover and glide via FLIP.
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const pressedInteractive = useRef(false);
  const preDragCanvas = useRef<StatsWidgetConfig[] | null>(null);
  const flip = useFlipList(canvas.map((widget) => widget.id).join('|'));
  const startDrag = (id: string) => { preDragCanvas.current = canvas; setDraggingId(id); };
  const liveReorder = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const from = canvas.findIndex((widget) => widget.id === fromId);
    const to = canvas.findIndex((widget) => widget.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...canvas];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    flip.snapshot();
    setCanvas(next);
  };
  // One undo step per drag gesture: commit the final order once, remembering the pre-drag snapshot.
  const endDrag = () => {
    const before = preDragCanvas.current;
    preDragCanvas.current = null;
    setDraggingId(null);
    if (!before || before.map((widget) => widget.id).join('|') === canvas.map((widget) => widget.id).join('|')) return;
    pushHistory(before);
    saveLocalCanvas(canvas);
    onSaveCanvas?.(canvas);
  };

  const body = (widget: StatsWidgetConfig) => {
    switch (widget.type) {
      case 'kpi': return <KpiWidget widget={widget} ctx={ctx} />;
      case 'bar': return <BarWidget widget={widget} ctx={ctx} />;
      case 'donut': return <DonutWidget widget={widget} ctx={ctx} />;
      default: return <HeatmapWidget widget={widget} ctx={ctx} />;
    }
  };

  return (
    <div className={`flex-1 flex flex-col h-full min-w-0 overflow-y-auto ${isMobile ? 'px-4 pt-3 pb-24' : 'px-7 py-6'}`}>
    <div className="w-full max-w-[1120px] mx-auto min-w-0 flex flex-col">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5 shrink-0">
        <div>
          <h1 className="text-22 font-semibold tracking-tight text-[color:var(--text-primary)]">{t('views.stats.reports')}</h1>
          <p className="text-13 text-[color:var(--text-secondary)] mt-0.5">{t('views.stats.description')}</p>
        </div>
        <div className="relative flex items-center gap-2">
          <button type="button" aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen((open) => !open)}
            className={`${toolBtn} bg-[color:var(--accent)] text-[color:var(--on-accent)] hover:opacity-95`}>
            <Plus className="w-3.5 h-3.5" />{t('views.stats.addChart')}
          </button>
          <button type="button" aria-pressed={editing} onClick={() => setEditing((on) => !on)}
            className={`${toolBtn} border border-[color:var(--border-hairline)] ${editing ? 'bg-[#2DBE60] text-white border-transparent' : 'bg-[color:var(--surface)] text-[color:var(--text-primary)]'}`}>
            {editing ? t('views.common.done') : t('views.stats.editCanvas')}
          </button>
          {history.length > 0 && (
            <button type="button" onClick={undo} title={t('views.stats.undoShortcut')} aria-label={t('views.stats.undoLast')}
              className={`${toolBtn} border border-[color:var(--border-hairline)] bg-[color:var(--surface)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]`}>
              <Undo2 className="w-3.5 h-3.5" />{t('views.stats.undo')}
            </button>
          )}
          <button type="button" onClick={() => commit(defaultCanvas())}
            className={`${toolBtn} border border-[color:var(--border-hairline)] bg-[color:var(--surface)] text-[color:var(--text-secondary)]`}>
            <RotateCcw className="w-3.5 h-3.5" />{t('views.stats.restoreDefaults')}
          </button>
          {addOpen && (
            <div role="menu" className="absolute right-0 top-full mt-1 z-20 w-40 rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] py-1">
              {(Object.keys(TYPE_LABEL) as StatsWidgetType[]).map((type) => (
                <button key={type} type="button" role="menuitem" onClick={() => add(type)}
                  className="w-full text-left px-3 py-2 text-xs text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]">{t(TYPE_LABEL[type])}</button>
              ))}
            </div>
          )}
        </div>
      </div>

      {canvas.length === 0 ? (
        <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] py-16 px-6 text-center">
          <p className="text-sm font-medium text-[color:var(--text-primary)]">{t('views.stats.emptyCanvas')}</p>
          <p className="text-xs text-[color:var(--text-muted)] mt-1.5">{t('views.stats.emptyCanvasHint')}</p>
        </div>
      ) : (
        <div className={`grid gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {canvas.map((widget, index) => (
            <div key={widget.id} ref={flip.ref(widget.id)}
              className={`min-w-0 ${widget.span === 2 && !isMobile ? 'col-span-2' : ''}`}>
            <section aria-label={widgetTitle(widget)}
              draggable={editing}
              onMouseDown={(e) => { pressedInteractive.current = !!(e.target as HTMLElement).closest('button, input, select, textarea, a'); }}
              onDragStart={(e) => {
                if (!editing || pressedInteractive.current) { e.preventDefault(); return; }
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', widget.id);
                startDrag(widget.id);
              }}
              onDragOver={(e) => {
                if (!editing || !draggingId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                liveReorder(draggingId, widget.id);
              }}
              onDrop={(e) => {
                if (!editing || !draggingId) return;
                e.preventDefault();
                endDrag();
              }}
              onDragEnd={endDrag}
              className={`h-full rounded-2xl border shadow-[var(--card-shadow)] p-5 transition-[opacity,scale,box-shadow,background-color] duration-150 ${editing ? 'cursor-grab active:cursor-grabbing' : ''} ${draggingId === widget.id ? 'opacity-35 scale-[0.98] border-dashed border-[color:var(--accent)] bg-[color:color-mix(in_srgb,var(--accent)_4%,transparent)]' : `bg-[color:var(--surface)] ${editing ? 'border-dashed border-[color:color-mix(in_srgb,var(--accent)_50%,transparent)] dark:border-[color:color-mix(in_srgb,var(--accent)_50%,transparent)]' : 'border-[color:var(--border-hairline)]'}`}`}>
              <header className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-1.5 min-w-0">
                  {editing && (
                    <span aria-hidden="true" title={t('views.stats.dragToReorder')} className="shrink-0 -ml-1 p-0.5 rounded-md text-[color:var(--text-muted)] hover:text-[color:var(--accent)] cursor-grab active:cursor-grabbing touch-none">
                      <GripVertical className="w-4 h-4" />
                    </span>
                  )}
                  <h2 className="text-sm font-semibold text-[color:var(--text-primary)] truncate">{widgetTitle(widget)}</h2>
                </div>
                {editing && (
                  <div className="flex items-center shrink-0">
                    <button type="button" onClick={() => setEditor(widget)} aria-label={t('views.stats.configureChart')} title={t('views.stats.configure')} className={iconBtn}><Settings2 className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={t('views.stats.moveUp')} title={t('views.stats.moveUp')} className={iconBtn}><ChevronUp className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => move(index, 1)} disabled={index === canvas.length - 1} aria-label={t('views.stats.moveDown')} title={t('views.stats.moveDown')} className={iconBtn}><ChevronDown className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => remove(widget.id)} aria-label={t('views.stats.deleteChart')} title={t('views.common.delete')} className={`${iconBtn} hover:!text-[color:var(--priority-high)]`}><X className="w-3.5 h-3.5" /></button>
                  </div>
                )}
              </header>
              {body(widget)}
            </section>
            </div>
          ))}
        </div>
      )}

      <StatsWidgetEditor widget={editor} onSave={save} onDismiss={() => setEditor(null)} />
      {toast && (
        <div role="status" aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-xl bg-[color:color-mix(in_srgb,var(--text-primary)_90%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--text-primary)_90%,transparent)] text-white dark:text-[#16171A] text-xs font-medium shadow-lg pointer-events-none animate-fade-in">
          {toast}
        </div>
      )}
    </div>
    </div>
  );
};
