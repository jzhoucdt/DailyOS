import { t, useI18n } from '../i18n';
import React, { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { DockedDetailExitContext } from './TaskWorkspaceLayout';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useFlipList } from '../lib/useFlipList';
import {
  Bell,
  Calendar,
  CalendarClock,
  FileText,
  Flag,
  Folder,
  Image as ImageIcon,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  Timer,
  Trash2,
  X,
  Check,
  Maximize2,
  Ban,
  RotateCcw,
  Tag,
} from 'lucide-react';
import type { CustomList, Priority, Task } from '../types';
import { emptyTaskRange, formatTaskDetailTiming } from '../features/tasks/taskTiming';
import { useHashTagAutocomplete } from '../features/tasks/HashTagAutocomplete';
import { resolveTagColor } from '../utils/colorUtils';
import { DateTimeRangeSheet, type DateTimeRangeValue } from './DateTimeRangeSheet';
import { HalfSheet } from './HalfSheet';
import { PRIORITY_CONFIG } from './taskPresentation';
import { TaskCheckbox } from './TaskCheckbox';
import { splitReminderOffsets } from '../features/tasks/reminderMeta';

function reminderSummary(offsets: number[] | undefined): string {
  const parts = splitReminderOffsets(offsets);
  const count = parts.offsets.length + (parts.atEnd ? 1 : 0);
  if (count === 0) return t('tasks.addReminder');
  if (count > 1 || parts.atEnd || parts.persistent) return t('tasks.reminderSummary', { count, status: parts.persistent ? t('tasks.persistentReminderSuffix') : '' });
  const offset = parts.offsets[0] ?? 0;
  if (offset === 0) return t('tasks.reminderOnTime');
  if (offset === 1440) return t('tasks.reminderDayBefore');
  if (offset === 60) return t('tasks.reminderHourBefore');
  return t('tasks.reminderMinutesBefore', { count: offset });
}

interface TaskDetailDrawerProps {
  task: Task | null;
  onClose: () => void;
  onUpdateTask: (taskId: string, patch: Partial<Task>, schedule?: DateTimeRangeValue, scheduleKind?: 'due' | 'block') => void | Promise<void>;
  onDeleteTask: (taskId: string) => void | Promise<void>;
  onUploadAttachments?: (taskId: string, files: File[]) => Promise<void>;
  onRemoveAttachment?: (taskId: string, attachmentId: string) => Promise<void>;
  onOpenAttachment?: (taskId: string, attachmentId: string) => void | Promise<void>;
  onStartFocusWithTask?: (taskId: string) => void;
  customLists?: CustomList[];
  availableTags?: { id: string; label: string; color: string | null }[];
  onUpsertTag?: (name: string, colorHex: string | null) => Promise<string>;
  schedule?: DateTimeRangeValue;
  blockSchedule?: DateTimeRangeValue;
  presentation: 'mobile' | 'overlay' | 'docked';
}

export function TaskDetailDrawer({ task, presentation, ...props }: TaskDetailDrawerProps) {
  const { t } = useI18n();
  const docked = presentation === 'docked';
  const overlay = presentation === 'overlay';
  const content = task && <TaskDetailContent key={task.id} {...props} task={task} docked={docked} />;
  if (docked) return <DockedDetail>{content}</DockedDetail>;
  return (
    <HalfSheet open={!!task} onDismiss={props.onClose} title={t('tasks.details')} subtleBackdrop={overlay}
      className={overlay ? 'task-detail-overlay' : undefined}>
      {content}
    </HalfSheet>
  );
}

function DockedDetail({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const onExitComplete = useContext(DockedDetailExitContext);
  const panelClass = 'relative h-full w-full overflow-hidden bg-[color:var(--surface-inset)]';
  if (reducedMotion) return children && <div className={panelClass}>{children}</div>;
  // The workspace grid owns the column width. The column mounts with the first selected task, so the panel
  // slides in on mount; AnimatePresence retains the last task during exit before the column collapses.
  return <AnimatePresence onExitComplete={onExitComplete}>
    {children && <motion.div key="task-detail"
      initial={{ opacity: 0, x: 28 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 28 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className={`${panelClass} will-change-[transform,opacity]`}>
      {children}
    </motion.div>}
  </AnimatePresence>;
}

const TaskDetailContent: React.FC<Omit<TaskDetailDrawerProps, 'task' | 'presentation'> & { task: Task; docked: boolean }> = ({
  task,
  onClose,
  onUpdateTask: persistTask,
  onDeleteTask,
  onUploadAttachments,
  onRemoveAttachment,
  onOpenAttachment,
  onStartFocusWithTask,
  customLists = [],
  availableTags = [],
  onUpsertTag,
  schedule = emptyTaskRange,
  blockSchedule,
  docked,
}) => {
  const { t } = useI18n();
  const { dateLabel, timeLabel } = formatTaskDetailTiming(task, blockSchedule);
  const [newSubtask, setNewSubtask] = useState('');
  const [newComment, setNewComment] = useState('');
  const [showDatePicker, setShowDatePicker] = useState<'due' | 'block'>();
  const [showPriorityPicker, setShowPriorityPicker] = useState(false);
  const [showListPicker, setShowListPicker] = useState(false);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [imgErrorIds, setImgErrorIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState('');
  const [draftTitle, setDraftTitle] = useState<string>();
  const [draftDescription, setDraftDescription] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);

  async function run(action: () => void | Promise<void>) {
    setError('');
    try {
      await action();
      return true;
    } catch {
      setError(t('tasks.saveFailed'));
      return false;
    }
  }

  const onUpdateTask = (id: string, patch: Partial<Task>, range?: DateTimeRangeValue, kind?: 'due' | 'block') =>
    run(() => persistTask(id, patch, range, kind));

  const listName =
    task.listId === 'inbox'
      ? t('tasks.inbox')
      : customLists.find((l) => l.id === task.listId)?.name || t('tasks.inbox');
  const listColor =
    task.listId === 'inbox'
      ? '#5A4FD8'
      : customLists.find((l) => l.id === task.listId)?.color || '#5A4FD8';

  const completedSubCount = task.subtasks.filter((s) => s.completed).length;
  const isAbandoned = task.status === 'abandoned';

  const sameTag = (a: string, b: string) => a.replace(/^#+/, '').toLowerCase() === b.replace(/^#+/, '').toLowerCase();
  const hasTag = (label: string) => task.tags.some((t) => sameTag(t, label));
  const tagColor = (label: string) => {
    const tag = availableTags.find((t) => sameTag(t.label, label));
    return tag ? resolveTagColor(tag.id, tag.color) : '#8F959E';
  };
  const toggleTag = (label: string) => {
    void onUpdateTask(task.id, {
      tags: hasTag(label) ? task.tags.filter((t) => !sameTag(t, label)) : [...task.tags, label],
    });
  };

  const [dragTag, setDragTag] = useState<string | null>(null);
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const tagRow = useRef<HTMLDivElement>(null);
  // While dragging, pills re-order locally on dragover (FLIP glide); the order is persisted once on drop/dragend.
  const shownTags = dragOrder ?? task.tags;
  const tagFlip = useFlipList(shownTags.join('|'));
  const liveMoveTag = (from: string, to: string) => {
    if (!dragOrder || sameTag(from, to)) return;
    const fromIndex = dragOrder.findIndex((t) => sameTag(t, from));
    const toIndex = dragOrder.findIndex((t) => sameTag(t, to));
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    tagFlip.snapshot();
    const next = [...dragOrder];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved!);
    setDragOrder(next);
  };
  const endTagDrag = () => {
    const order = dragOrder;
    setDragTag(null);
    setDragOrder(null);
    if (order && order.join('\u0000') !== task.tags.join('\u0000')) void onUpdateTask(task.id, { tags: order });
  };

  // Close the tag popover on outside click or Escape.
  useEffect(() => {
    if (!showTagPicker) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!tagRow.current?.contains(event.target as Node)) setShowTagPicker(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowTagPicker(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showTagPicker]);

  // Docked panel: Escape closes it, unless something inside (popover, sheet, lightbox, autocomplete) already consumed the key.
  const overlayOpen = showTagPicker || showPriorityPicker || showListPicker || !!showDatePicker || !!previewImage;
  useEffect(() => {
    if (!docked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || overlayOpen) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches?.('input, textarea')) target.blur();
      onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [docked, overlayOpen, onClose]);

  const hashTags = useHashTagAutocomplete<HTMLTextAreaElement>({
    value: draftDescription ?? task.description,
    tags: availableTags,
    onValueChange: setDraftDescription,
    onSelectTag: async (name, nextValue) => {
      const label = `#${name}`;
      await run(async () => {
        if (!availableTags.some((t) => sameTag(t.label, label))) await onUpsertTag?.(name, null);
        await persistTask(task.id, hasTag(label) ? { description: nextValue } : { description: nextValue, tags: [...task.tags, label] });
      });
    },
  });

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newTag.trim().replace(/^#+/, '');
    if (!name) return;
    const label = `#${name}`;
    const known = availableTags.some((t) => sameTag(t.label, label));
    const saved = await run(async () => {
      if (!known) await onUpsertTag?.(name, null);
      if (!hasTag(label)) await persistTask(task.id, { tags: [...task.tags, label] });
    });
    if (saved) setNewTag('');
  };

  const handleToggleSubtask = (subId: string) => {
    onUpdateTask(task.id, {
      subtasks: task.subtasks.map((s) =>
        s.id === subId ? { ...s, completed: !s.completed } : s
      ),
    });
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    const added = await onUpdateTask(task.id, {
      subtasks: [
        ...task.subtasks,
        { id: crypto.randomUUID(), title: trimmed, completed: false },
      ],
    });
    if (added) setNewSubtask('');
  };

  const handleDeleteSubtask = (subId: string) => {
    onUpdateTask(task.id, {
      subtasks: task.subtasks.filter((s) => s.id !== subId),
    });
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newComment.trim();
    if (!trimmed) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const added = await onUpdateTask(task.id, {
      comments: [
        {
          id: crypto.randomUUID(),
          author: t('tasks.me'),
          content: trimmed,
          timestamp: t('tasks.todayAt', { hour: hh, minute: mm }),
          type: 'note',
        },
        ...task.comments,
      ],
    });
    if (added) setNewComment('');
  };

  return (
    <>
      <div
        className={`flex h-full min-w-0 flex-col text-[color:var(--text-primary)]${docked ? '' : ' bg-[color:var(--surface)]'}`}
      >
        {/* Top Action Bar */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[color:var(--border-hairline)] shrink-0">
          <div className="flex items-center gap-2.5">
            <TaskCheckbox
              checked={task.completed}
              priority={task.priority}
              abandoned={isAbandoned}
              onChange={() => onUpdateTask(task.id, isAbandoned ? { status: 'todo' } : { completed: !task.completed })}
              label={isAbandoned ? t('tasks.restoreTask') : task.completed ? t('tasks.markIncomplete') : t('tasks.markComplete')}
            />
            <span className="text-xs text-[color:var(--text-secondary)] tabular-nums">
              {isAbandoned ? t('tasks.abandoned') : task.completed ? t('tasks.completed') : t('tasks.inProgress')}
            </span>
          </div>

          <div className="flex items-center gap-1">
            {onStartFocusWithTask && (
              <button
                type="button"
                onClick={() => onStartFocusWithTask(task.id)}
                title={t('tasks.startPomodoro')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--accent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
              >
                <Timer className="w-3.5 h-3.5" />
                <span>{t('tasks.focus')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void onUpdateTask(task.id, { status: isAbandoned ? 'todo' : 'abandoned' })}
              title={isAbandoned ? t('tasks.restoreTask') : t('tasks.abandonTask')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
            >
              {isAbandoned ? <RotateCcw className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
              <span>{isAbandoned ? t('tasks.restoreTask') : t('tasks.abandon')}</span>
            </button>
            <button
              type="button"
              onClick={() => void run(() => onDeleteTask(task.id)).then((deleted) => { if (deleted) onClose(); })}
              title={t('tasks.deleteTask')}
              className="p-2 rounded-lg text-[color:var(--text-secondary)] hover:text-[color:var(--priority-high)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title={t('tasks.closeDetails')}
              className="p-2 rounded-lg text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-5 py-5 space-y-6">
          {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
          {/* Title & Description */}
          <div className="space-y-3">
            <textarea
              value={draftTitle ?? task.title}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={() => {
                const title = draftTitle?.trim();
                if (!title || title === task.title) { setDraftTitle(undefined); return; }
                void onUpdateTask(task.id, { title });
              }}
              rows={2}
              placeholder={t('tasks.titlePlaceholder')}
              className={`w-full resize-none bg-transparent text-17 font-semibold leading-snug focus:outline-none placeholder:text-[color:var(--text-muted)] ${
                task.completed || isAbandoned ? 'line-through text-[color:var(--text-muted)]' : ''
              }`}
            />
            <div className="relative">
            <textarea
              ref={hashTags.ref}
              value={draftDescription ?? task.description}
              {...hashTags.bind}
              onBlur={() => {
                hashTags.bind.onBlur();
                if (draftDescription !== undefined && draftDescription !== task.description) {
                  void onUpdateTask(task.id, { description: draftDescription });
                }
              }}
              rows={3}
              placeholder={t('tasks.descriptionPlaceholder')}
              className="w-full resize-none bg-[color:var(--surface-inset)] rounded-xl px-3.5 py-2.5 text-13-5 leading-relaxed text-[color:var(--text-primary)] dark:text-[#E2E0D8] placeholder:text-[color:var(--text-muted)] border border-transparent focus:border-[color:color-mix(in_srgb,var(--accent)_40%,transparent)] focus:outline-none transition-colors"
            />
            {hashTags.popover}
            </div>
          </div>

          {/* Schedule, Lunar Tag, List & Priority Metadata Rows */}
          <div className="border-y border-[color:var(--border-hairline)] py-3.5 space-y-3">
            {/* Due Date & Lunar Row */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowDatePicker('due');
                  setShowPriorityPicker(false);
                  setShowListPicker(false);
                }}
                className="w-full flex items-start justify-between gap-3 text-left py-1 rounded-lg hover:bg-[color:var(--surface-hover)] px-2 -mx-2 transition-colors"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <Calendar className="w-4 h-4 mt-0.5 text-[color:var(--accent)] shrink-0" />
                  <span className="w-9 shrink-0 whitespace-nowrap mt-0.5 text-11-5 font-medium text-[color:var(--text-secondary)]">{t('tasks.date')}</span>
                  <div className="min-w-0">
                    <div className="text-13-5 font-medium text-[color:var(--text-primary)] tabular-nums">
                      {dateLabel}
                    </div>
                    <div className="text-xs text-[color:var(--text-secondary)] mt-0.5">
                      {task.lunarTag}
                    </div>
                  </div>
                </div>
                <span className="text-xs text-[color:var(--text-muted)] shrink-0 mt-0.5">
                  {t('tasks.change')}
                </span>
              </button>

            </div>
            <button type="button" onClick={() => {
              setShowDatePicker('block');
              setShowPriorityPicker(false);
              setShowListPicker(false);
            }} className="w-full flex items-start justify-between gap-3 text-left py-1 rounded-lg hover:bg-[color:var(--surface-hover)] px-2 -mx-2 transition-colors">
              <span className="flex min-w-0 items-start gap-2.5 text-13-5 font-medium text-[color:var(--text-primary)] tabular-nums">
                <CalendarClock className="w-4 h-4 mt-0.5 text-[color:var(--accent)] shrink-0" />
                <span className="w-9 shrink-0 whitespace-nowrap mt-0.5 text-11-5 font-medium text-[color:var(--text-secondary)]">{t('tasks.time')}</span>
                <span className="min-w-0 wrap-anywhere">{timeLabel}</span>
              </span>
              <span className="text-xs text-[color:var(--text-muted)] shrink-0">{t('tasks.change')}</span>
            </button>

            {/* Reminder Row */}
            <button type="button" onClick={() => {
              setShowDatePicker(blockSchedule?.date ? 'block' : 'due');
              setShowPriorityPicker(false);
              setShowListPicker(false);
            }} className="w-full flex items-center justify-between gap-3 text-left py-1 rounded-lg hover:bg-[color:var(--surface-hover)] px-2 -mx-2 transition-colors">
              <span className="flex items-center gap-2.5 text-13-5 font-medium text-[color:var(--text-primary)]">
                <Bell className="w-4 h-4 text-[color:var(--accent)] shrink-0" />
                {reminderSummary((blockSchedule ?? schedule).reminderOffsets)}
              </span>
              <span className="text-xs text-[color:var(--text-muted)] shrink-0">{t('tasks.change')}</span>
            </button>

            {/* Priority & List Row */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowListPicker((v) => !v);
                    setShowPriorityPicker(false);
                    setShowDatePicker(undefined);
                  }}
                  className="flex items-center gap-2 px-2 py-1.5 -ml-2 rounded-lg text-13 text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] transition-colors"
                >
                  <Folder className="w-3.5 h-3.5" style={{ color: listColor }} />
                  <span>{listName}</span>
                </button>
                {showListPicker && (
                  <div className="absolute left-0 top-10 z-20 w-44 p-1.5 rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-lg">
                    {[
                      { id: 'inbox' as const, name: t('tasks.inbox'), color: '#5A4FD8' },
                      ...customLists,
                    ].map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => {
                          onUpdateTask(task.id, { listId: l.id });
                          setShowListPicker(false);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[#F5F6F8] dark:hover:bg-[#26272C] transition-colors"
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: l.color }}
                          />
                          {l.name}
                        </span>
                        {task.listId === l.id && (
                          <Check className="w-3.5 h-3.5 text-[color:var(--accent)]" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowPriorityPicker((v) => !v);
                    setShowListPicker(false);
                    setShowDatePicker(undefined);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-13 hover:bg-[color:var(--surface-hover)] transition-colors"
                  style={{ color: PRIORITY_CONFIG[task.priority].color }}
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span className="font-medium">
                    {PRIORITY_CONFIG[task.priority].label}
                  </span>
                </button>
                {showPriorityPicker && (
                  <div className="absolute right-0 top-10 z-20 w-36 p-1.5 rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-lg">
                    {(['high', 'medium', 'low', 'none'] as Priority[]).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          onUpdateTask(task.id, { priority: p });
                          setShowPriorityPicker(false);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs hover:bg-[#F5F6F8] dark:hover:bg-[#26272C] transition-colors"
                      >
                        <span
                          className="flex items-center gap-2 font-medium"
                          style={{ color: PRIORITY_CONFIG[p].color }}
                        >
                          <Flag className="w-3 h-3" />
                          {PRIORITY_CONFIG[p].label}
                        </span>
                        {task.priority === p && (
                          <Check className="w-3.5 h-3.5 text-[color:var(--accent)]" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Tags Row */}
            <div ref={tagRow} className="relative flex items-start gap-2.5 pt-1">
              <Tag className="w-3.5 h-3.5 mt-1.5 text-[color:var(--text-secondary)] shrink-0" />
              <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                {shownTags.map((label, index) => (
                  <div
                    key={label}
                    ref={tagFlip.ref(label)}
                    role="listitem"
                    draggable
                    title={t('tasks.reorderTagsHint')}
                    onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', label); setDragTag(label); setDragOrder([...task.tags]); }}
                    onDragOver={(event) => {
                      if (!dragTag) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                      liveMoveTag(dragTag, label);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      endTagDrag();
                    }}
                    onDragEnd={endTagDrag}
                    className={`inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-full text-xs font-medium bg-[#F1EFE9] dark:bg-[#212226] text-[color:var(--text-primary)] dark:text-[#E2E0D8] cursor-grab active:cursor-grabbing select-none transition-[box-shadow,opacity,scale] duration-150 ${
                      dragTag === label
                        ? 'opacity-40 scale-95 ring-1 ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]'
                        : index === 0 ? 'ring-1 ring-[color:color-mix(in_srgb,var(--accent)_25%,transparent)]' : ''
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tagColor(label) }} />
                    {label}
                    <button
                      type="button"
                      onClick={() => toggleTag(label)}
                      aria-label={t('tasks.removeTag', { name: label })}
                      className="p-0.5 rounded-full text-[color:var(--text-muted)] hover:text-[color:var(--priority-high)] active:scale-[0.97] transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setShowTagPicker((v) => !v);
                    setShowListPicker(false);
                    setShowPriorityPicker(false);
                    setShowDatePicker(undefined);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-[color:var(--accent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] active:scale-[0.97] transition-all"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t('tasks.addTag')}</span>
                </button>
              </div>
              {showTagPicker && (
                <div className="absolute left-6 top-9 z-20 w-56 p-1.5 rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-lg">
                  <div className="max-h-48 overflow-y-auto">
                    {availableTags.length === 0 && (
                      <p className="px-2.5 py-2 text-xs text-[color:var(--text-muted)]">{t('tasks.noTagsYet')}</p>
                    )}
                    {availableTags.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleTag(t.label)}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[#F5F6F8] dark:hover:bg-[#26272C] transition-colors"
                      >
                        <span className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: resolveTagColor(t.id, t.color) }} />
                          {t.label}
                        </span>
                        {hasTag(t.label) && <Check className="w-3.5 h-3.5 text-[color:var(--accent)]" />}
                      </button>
                    ))}
                  </div>
                  <form onSubmit={handleCreateTag} className="mt-1 pt-1.5 border-t border-[color:var(--border-hairline)]">
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      placeholder={t('tasks.newTagEnter')}
                      className="w-full bg-transparent px-2.5 py-1.5 text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none"
                    />
                  </form>
                  <div className="mt-1 pt-1.5 border-t border-[color:var(--border-hairline)] flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowTagPicker(false)}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium text-[color:var(--accent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] active:scale-[0.97] transition-all"
                    >
                      {t('tasks.done')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Subtasks Section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[color:var(--text-secondary)]">
                {t('tasks.subtaskChecklist')}
              </h4>
              {task.subtasks.length > 0 && (
                <span className="text-xs text-[color:var(--text-muted)] tabular-nums">
                  {completedSubCount}/{task.subtasks.length}
                </span>
              )}
            </div>

            {task.subtasks.length > 0 && (
              <div className="w-full h-1 rounded-full bg-[color:var(--border-hairline)] overflow-hidden">
                <div
                  className="h-full bg-[#2DBE60] transition-all duration-300 rounded-full"
                  style={{
                    width: `${(completedSubCount / task.subtasks.length) * 100}%`,
                  }}
                />
              </div>
            )}

            <div className="space-y-1">
              {task.subtasks.map((sub) => (
                <div
                  key={sub.id}
                  className="group flex items-center gap-2.5 py-1.5 px-2 -mx-2 rounded-lg hover:bg-[color:var(--surface-hover)] transition-colors"
                >
                  <TaskCheckbox
                    size="sm"
                    checked={sub.completed}
                    priority="none"
                    onChange={() => handleToggleSubtask(sub.id)}
                    label={t('tasks.namedSubtask', { title: sub.title })}
                  />
                  <span
                    className={`flex-1 text-13-5 leading-snug ${
                      sub.completed
                        ? 'line-through text-[color:var(--text-muted)]'
                        : 'text-[color:var(--text-primary)]'
                    }`}
                  >
                    {sub.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteSubtask(sub.id)}
                    aria-label={t('tasks.deleteSubtask')}
                    className="opacity-0 group-hover:opacity-100 p-1 text-[color:var(--text-muted)] hover:text-[color:var(--priority-high)] transition-opacity"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddSubtask} className="flex items-center gap-2 pt-1">
              <Plus className="w-4 h-4 text-[color:var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                placeholder={t('tasks.addSubtaskPlaceholder')}
                className="flex-1 bg-transparent text-13-5 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none py-1"
              />
              {newSubtask.trim() && (
                <button
                  type="submit"
                  className="text-xs font-medium text-[color:var(--accent)] hover:underline px-1.5"
                >
                  {t('tasks.add')}
                </button>
              )}
            </form>
          </div>

          {/* Attachments Section */}
          <div className="space-y-3 pt-2 border-t border-[color:var(--border-hairline)]">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-[color:var(--text-secondary)] flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" />
                <span>{t('tasks.attachments')}</span>
              </h4>
              {onUploadAttachments && <button
                type="button"
                onClick={() => fileInput.current?.click()}
                className="text-xs text-[color:var(--accent)] hover:underline"
              >
                {t('tasks.addFile')}
              </button>}
              <input ref={fileInput} type="file" multiple hidden onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (files.length && onUploadAttachments) void run(() => onUploadAttachments(task.id, files));
              }} />
            </div>

            {task.attachments.length === 0 ? (
              <p className="text-xs text-[color:var(--text-muted)]">
                {t('tasks.noAttachments')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {task.attachments.map((att) =>
                  att.type === 'image' && att.url ? (
                    <div
                      key={att.id}
                      className="group relative rounded-xl overflow-hidden border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)]"
                    >
                      {!imgErrorIds[att.id] ? (
                        <div className="relative aspect-[4/3] w-full overflow-hidden">
                          <img
                            src={att.url}
                            alt={att.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setImgErrorIds((prev) => ({ ...prev, [att.id]: true }))
                            }
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                          <button
                            type="button"
                            onClick={() => setPreviewImage(att.url || null)}
                            className="absolute right-2.5 top-2.5 p-1.5 rounded-lg bg-[color:color-mix(in_srgb,var(--text-primary)_65%,transparent)] text-white opacity-0 group-hover:opacity-100 transition-opacity backdrop-blur-sm"
                            aria-label={t('tasks.zoomPreview')}
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="aspect-[4/3] w-full flex flex-col items-center justify-center bg-gradient-to-br from-[#EFECE4] to-[#E3DFD4] dark:from-[#1D1E22] dark:to-[#1F1E1C] text-[color:var(--text-secondary)] gap-1.5">
                          <ImageIcon className="w-6 h-6" />
                          <span className="text-xs">{att.name}</span>
                        </div>
                      )}
                      <div className="px-3 py-2 flex items-center justify-between text-xs bg-[color:var(--surface)]">
                        <span className="truncate font-medium text-[color:var(--text-primary)]">
                          {att.name}
                        </span>
                        <span className="text-[color:var(--text-muted)] tabular-nums shrink-0 ml-2">
                          {att.size}
                        </span>
                        {onRemoveAttachment && <button type="button" aria-label={t('tasks.deleteFile', { name: att.name })}
                          onClick={() => void run(() => onRemoveAttachment(task.id, att.id))}
                          className="ml-2 text-[color:var(--text-muted)] hover:text-[color:var(--priority-high)]"><X className="w-3.5 h-3.5" /></button>}
                      </div>
                    </div>
                  ) : (
                    <div
                      key={att.id}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)]"
                    >
                      <div className="w-8 h-8 rounded-lg bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] flex items-center justify-center text-[color:var(--accent)] shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        {onOpenAttachment
                          ? <button type="button" onClick={() => void run(() => onOpenAttachment(task.id, att.id))} className="max-w-full text-left text-13 font-medium truncate text-[color:var(--text-primary)] hover:underline">{att.name}</button>
                          : <div className="text-13 font-medium truncate text-[color:var(--text-primary)]">{att.name}</div>}
                        <div className="text-11 text-[color:var(--text-muted)] tabular-nums">
                          {att.type.toUpperCase()} · {att.size}
                        </div>
                      </div>
                      {onRemoveAttachment && <button type="button" aria-label={t('tasks.deleteFile', { name: att.name })}
                        onClick={() => void run(() => onRemoveAttachment(task.id, att.id))}
                        className="text-[color:var(--text-muted)] hover:text-[color:var(--priority-high)]"><X className="w-3.5 h-3.5" /></button>}
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          {/* Comments / Activity Log Timeline */}
          <div className="space-y-3.5 pt-2 border-t border-[color:var(--border-hairline)]">
            <h4 className="text-xs font-semibold text-[color:var(--text-secondary)] flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{t('tasks.commentsCount', { count: task.comments.length })}</span>
            </h4>

            <div className="space-y-3.5">
              {task.comments.length === 0 ? (
                <p className="text-xs text-[color:var(--text-muted)]">
                  {t('tasks.noComments')}
                </p>
              ) : (
                task.comments.map((cm) => (
                  <div key={cm.id} className="relative pl-4">
                    <span
                      className="absolute left-0 top-1.5 w-1.5 h-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          cm.type === 'ai-extract'
                            ? '#5A4FD8'
                            : cm.type === 'activity'
                            ? '#2DBE60'
                            : '#A9ADB6',
                      }}
                    />
                    <div className="flex items-center gap-2 text-11-5 text-[color:var(--text-secondary)]">
                      <span className="font-medium text-[color:var(--text-primary)] dark:text-[#E2E0D8]">
                        {cm.author}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{cm.timestamp}</span>
                    </div>
                    <p className="text-13 leading-relaxed text-[color:color-mix(in_srgb,var(--text-primary)_90%,transparent)] dark:text-[#D5D3CB] mt-1">
                      {cm.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Sticky Bottom Comment Input */}
        <form
          onSubmit={handleAddComment}
          className="px-4 py-3 border-t border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] flex items-center gap-2 shrink-0"
        >
          <input
            type="text"
            value={newComment}
            onChange={(e) => setNewComment(e.target.value)}
            placeholder={t('tasks.commentPlaceholder')}
            className="min-w-0 flex-1 bg-[color:var(--surface)] border border-[color:var(--border-hairline)] rounded-xl px-3.5 py-2 text-13 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors"
          />
          <button
            type="submit"
            disabled={!newComment.trim()}
            aria-label={t('tasks.sendComment')}
            className="p-2.5 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] disabled:opacity-35 hover:opacity-90 active:scale-95 transition-all shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>

      <DateTimeRangeSheet open={!!showDatePicker}
        title={showDatePicker === 'block' ? t('calendar.block') : t('tasks.dateTimeRange')}
        value={showDatePicker === 'block' ? blockSchedule ?? emptyTaskRange : schedule}
        onChange={(range) => { void onUpdateTask(task.id, {}, range, showDatePicker); }}
        onDismiss={() => setShowDatePicker(undefined)} />

      {/* Image Lightbox Modal */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full rounded-2xl overflow-hidden bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-2xl"
          >
            <img
              src={previewImage}
              alt={t('tasks.attachmentPreview')}
              referrerPolicy="no-referrer"
              className="w-full h-auto max-h-[75vh] object-contain"
            />
            <button
              type="button"
              onClick={() => setPreviewImage(null)}
              className="absolute top-3 right-3 p-2 rounded-full bg-[color:color-mix(in_srgb,var(--text-primary)_70%,transparent)] text-white hover:bg-[color:var(--text-primary)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
