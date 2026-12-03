import { t, useI18n } from '../i18n';
import { useState, type FormEvent } from 'react';
import { useKeyboardAwareFocus, useVisualViewportInset } from '../lib/useVisualViewportInset';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import { useFlipList } from '../lib/useFlipList';
import { Bell, Flag, X } from 'lucide-react';
import type { CustomList, Priority, Task } from '../types';
import { formatTaskRange } from '../features/tasks/taskTiming';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { HalfSheet } from './HalfSheet';
import { mergeTagNames } from '../features/tasks/inlineTags';
import { useHashTagAutocomplete } from '../features/tasks/HashTagAutocomplete';
import { resolveTagColor } from '../utils/colorUtils';
import { PRIORITY_CONFIG } from './taskPresentation';
import { DEFAULT_NEW_TASK_REMINDER_OFFSETS } from '../features/tasks/reminderMeta';

interface Props {
  value: DateTimeRangeValue | null;
  customLists: CustomList[];
  availableTags?: { id: string; label: string; color: string | null }[];
  onUpsertTag?: (name: string, colorHex: string | null) => Promise<string>;
  onAddTask: (task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue) => void | Promise<void>;
  onClose: () => void;
}

const order: Priority[] = ['none', 'low', 'medium', 'high'];
const reminderOptions = [
  { get label() { return t('tasks.reminderAtStart'); }, value: 0 },
  { get label() { return t('tasks.reminder5Minutes'); }, value: 5 },
  { get label() { return t('tasks.reminder15Minutes'); }, value: 15 },
  { get label() { return t('tasks.reminder30Minutes'); }, value: 30 },
  { get label() { return t('tasks.reminder1Hour'); }, value: 60 },
  { get label() { return t('tasks.reminder1Day'); }, value: 1440 },
];
const choiceBase = 'px-2.5 py-1.5 rounded-lg text-xs font-medium active:scale-[0.97] transition-all';
const activeChoice = 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)]';
const inactiveChoice = 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]';
const field = 'w-full rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-3 py-2 text-13-5 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors';

export function CalendarQuickCreate({ value, customLists, availableTags, onUpsertTag, onAddTask, onClose }: Props) {
  const { t } = useI18n();
  return (
    <HalfSheet open={Boolean(value)} onDismiss={onClose} title={t('calendar.newBlock')} placement="bottom" initialFocus={false}>
      {value && <QuickForm key={`${value.date}|${value.startTime}|${value.endTime}`} value={value} customLists={customLists} availableTags={availableTags} onUpsertTag={onUpsertTag} onAddTask={onAddTask} onClose={onClose} />}
    </HalfSheet>
  );
}

function QuickForm({ value, customLists, availableTags = [], onUpsertTag, onAddTask, onClose }: Props & { value: DateTimeRangeValue }) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [priority, setPriority] = useState<Priority>('none');
  const [listId, setListId] = useState<Task['listId']>('inbox');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reminderOffsets, setReminderOffsets] = useState<number[]>(() => {
    const initial = value.reminderOffsets ?? [];
    return initial.length ? [...initial] : [...DEFAULT_NEW_TASK_REMINDER_OFFSETS];
  });
  const [dragTag, setDragTag] = useState<string | null>(null);

  const toggleReminder = (offset: number) => setReminderOffsets((current) =>
    current.includes(offset) ? current.filter((item) => item !== offset) : [...current, offset].sort((a, b) => a - b));
  const reminderCount = reminderOffsets.length;
  const reminderSummaryLabel = reminderCount === 0 ? t('tasks.noReminder') : reminderCount > 1 ? t('tasks.reminderCount', { count: reminderCount })
    : reminderOptions.find(({ value }) => value === reminderOffsets[0])?.label ?? t('tasks.custom');

  const bare = (label: string) => label.replace(/^#+/, '').trim();
  const hasTag = (label: string) => tags.some((t) => t.toLowerCase() === bare(label).toLowerCase());
  const toggleTag = (label: string) => setTags((current) => (hasTag(label) ? current.filter((t) => t.toLowerCase() !== bare(label).toLowerCase()) : mergeTagNames(current, [label])));
  const createTag = async () => {
    const name = bare(newTag);
    if (!name) return;
    try {
      if (!availableTags.some((t) => bare(t.label).toLowerCase() === name.toLowerCase())) await onUpsertTag?.(name, null);
      setTags((current) => mergeTagNames(current, [name]));
      setNewTag('');
    } catch {
      setError(t('tasks.createTagFailed'));
    }
  };

  const addHashTag = async (name: string) => {
    try {
      if (!availableTags.some((t) => bare(t.label).toLowerCase() === name.toLowerCase())) await onUpsertTag?.(name, null);
      setTags((current) => mergeTagNames(current, [name]));
    } catch {
      setError(t('tasks.createTagFailed'));
    }
  };
  const titleHash = useHashTagAutocomplete<HTMLInputElement>({ value: title, tags: availableTags, onValueChange: setTitle, onSelectTag: addHashTag });
  const noteHash = useHashTagAutocomplete<HTMLTextAreaElement>({ value: description, tags: availableTags, onValueChange: setDescription, onSelectTag: addHashTag });
  const { keyboardInset, availableHeight } = useVisualViewportInset();
  useKeyboardAwareFocus(titleHash.ref, keyboardInset);
  useCloseTopOverlay(true, onClose);

  /** Drop `from` onto `to`: it takes that pill's position, so dropping on the first pill makes it the primary-color tag. */
  const tagFlip = useFlipList(tags.join('|'));
  const liveMoveTag = (from: string, to: string) => {
    const lowerFrom = from.toLowerCase();
    const lowerTo = to.toLowerCase();
    if (lowerFrom === lowerTo) return;
    const fromIndex = tags.findIndex((t) => t.toLowerCase() === lowerFrom);
    const toIndex = tags.findIndex((t) => t.toLowerCase() === lowerTo);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    tagFlip.snapshot();
    setTags((current) => {
      const moving = current.find((t) => t.toLowerCase() === lowerFrom);
      const at = current.findIndex((t) => t.toLowerCase() === lowerTo);
      if (!moving || at < 0) return current;
      const next = current.filter((t) => t.toLowerCase() !== lowerFrom);
      next.splice(at, 0, moving);
      return next;
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      await onAddTask({
        title: trimmed, description: description.trim(), completed: false, priority, listId,
        dueDate: value.date, dueLabel: formatTaskRange(value, ''), lunarTag: '',
        tags, subtasks: [], comments: [], attachments: [],
      }, { ...value, reminderOffsets });
      onClose();
    } catch {
      setError(t('tasks.createFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col" style={{ paddingBottom: keyboardInset ? keyboardInset : undefined, maxHeight: availableHeight }}>
      <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-4 pt-2 pb-2">
        <button type="button" onClick={onClose} className="rounded-lg px-2 py-1.5 text-sm whitespace-nowrap text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] transition-colors">{t('tasks.cancel')}</button>
        <h2 className="min-w-0 truncate text-center text-sm font-semibold text-[color:var(--text-primary)]">{t('calendar.newBlock')}</h2>
        <button type="submit" disabled={!title.trim() || busy} className="rounded-full bg-[color:var(--accent)] px-4 py-1.5 text-sm font-medium whitespace-nowrap text-[color:var(--on-accent)] hover:opacity-90 disabled:opacity-40 active:scale-[0.97] transition-all">{t('tasks.create')}</button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pt-1 pb-3">
      <div className="rounded-xl bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-3 py-2 text-13 font-medium tabular-nums text-[color:var(--accent)]">
        {value.date} · {value.startTime}–{value.endTime}
      </div>
      <div className="relative">
        <input ref={titleHash.ref} type="text" value={title} {...titleHash.bind}
          onKeyDown={(event) => {
            titleHash.bind.onKeyDown(event);
            if (event.defaultPrevented || event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            if (window.innerWidth < 768 || window.matchMedia?.('(pointer: coarse)').matches) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          placeholder={t('tasks.titleEnter')} aria-label={t('tasks.taskTitle')} className={field} />
        {titleHash.popover}
      </div>
      <div className="flex items-center gap-2">
        <select value={String(listId)} onChange={(event) => setListId(event.target.value as Task['listId'])} aria-label={t('tasks.parentList')} className={`${field} flex-1 min-w-0`}>
          <option value="inbox">{t('tasks.inbox')}</option>
          {customLists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
        </select>
        <div className="flex items-center gap-1 shrink-0" role="group" aria-label={t('tasks.priority')}>
          {order.map((item) => (
            <button key={item} type="button" aria-pressed={priority === item} title={PRIORITY_CONFIG[item].shortLabel} onClick={() => setPriority(item)}
              className={`grid size-8 place-items-center rounded-lg transition-all active:scale-[0.97] ${priority === item ? 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] ring-1 ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]' : 'hover:bg-[color:var(--surface-hover)]'}`}
              style={{ color: PRIORITY_CONFIG[item].color }}>
              <Flag className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
      </div>
      <div className='space-y-2'>
        <div className='text-11 font-medium text-[color:var(--text-muted)]'>{t('tasks.tags')}</div>
        <div className='flex flex-wrap items-center gap-1.5' role='group' aria-label={t('tasks.tags')}>
          {tags.map((name, index) => {
            const item = availableTags.find((t) => bare(t.label).toLowerCase() === name.toLowerCase());
            const color = item ? resolveTagColor(item.id, item.color) : '#8F959E';
            return (
              <div key={name} ref={tagFlip.ref(name)} role='listitem' draggable title={t('tasks.reorderTagsHint')}
                onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', name); setDragTag(name); }}
                onDragOver={(event) => { if (!dragTag) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; liveMoveTag(dragTag, name); }}
                onDrop={(event) => { event.preventDefault(); setDragTag(null); }}
                onDragEnd={() => setDragTag(null)}
                className={`inline-flex cursor-grab select-none items-center gap-1 rounded-full border py-1 pl-2.5 pr-1.5 text-xs font-medium active:cursor-grabbing transition-[box-shadow,opacity,scale] duration-150 ${dragTag === name ? 'opacity-40 scale-95 ring-1 ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]' : index === 0 ? 'ring-1 ring-[color:color-mix(in_srgb,var(--accent)_25%,transparent)]' : ''}`}
                style={{ backgroundColor: `${color}22`, borderColor: color, color }}>
                {name}
                <button type='button' aria-label={t('tasks.removeTag', { name })} onClick={() => toggleTag(name)} className='grid place-items-center rounded-full outline-none hover:opacity-70 focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]'><X className='size-3' /></button>
              </div>
            );
          })}
          {availableTags.filter((tag) => !hasTag(tag.label)).map((tag) => (
            <button key={tag.id} type='button' aria-pressed={false} onClick={() => toggleTag(tag.label)}
              className='rounded-full border px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]'>
              <span className='mr-1.5 inline-block size-1.5 rounded-full align-middle' style={{ backgroundColor: resolveTagColor(tag.id, tag.color) }} />
              {bare(tag.label)}
            </button>
          ))}
          <input type='text' value={newTag} aria-label={t('tasks.newTag')} placeholder={t('tasks.addNewTag')}
            onChange={(event) => setNewTag(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void createTag();
            }}
            className='w-24 rounded-full border border-dashed border-[color:var(--border-hairline)] bg-transparent px-2.5 py-1 text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors' />
        </div>
      </div>
      <div className='relative'>
        <textarea ref={noteHash.ref} rows={2} value={description} {...noteHash.bind}
          placeholder={t('tasks.optionalNote')} aria-label={t('tasks.note')} className={`${field} resize-none`} />
        {noteHash.popover}
      </div>
      <div className='space-y-1.5'>
        <div className='flex items-center gap-2'>
          <Bell className='h-3.5 w-3.5 shrink-0 text-[color:var(--accent)]' />
          <span className='text-11 font-medium text-[color:var(--text-muted)]'>{t('tasks.reminder')}</span>
          <span className='text-xs text-[color:var(--text-secondary)] tabular-nums'>{reminderSummaryLabel}</span>
        </div>
        <div className='flex flex-wrap gap-1'>
          <button type='button' aria-pressed={reminderCount === 0}
            className={`${choiceBase} ${reminderCount === 0 ? activeChoice : inactiveChoice}`}
            onClick={() => setReminderOffsets([])}>{t('tasks.noReminder')}</button>
          {reminderOptions.map(({ label, value }) => {
            const selected = reminderOffsets.includes(value);
            return <button key={label} type='button' aria-pressed={selected}
              className={`${choiceBase} ${selected ? activeChoice : inactiveChoice}`}
              onClick={() => toggleReminder(value)}>{label}</button>;
          })}
        </div>
      </div>
      {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-[#E6E7EB] bg-[#FFFFFF] px-5 py-3 dark:border-[#26272C] dark:bg-[#17181B]">
        <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] transition-colors">{t('tasks.cancel')}</button>
        <button type="submit" disabled={!title.trim() || busy} className="px-4 py-1.5 rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40 active:scale-[0.97] transition-all">{t('tasks.create')}</button>
      </div>
    </form>
  );
}
