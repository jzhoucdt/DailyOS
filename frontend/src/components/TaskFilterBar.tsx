import { t, useI18n } from '../i18n';
import { useState, type ReactNode } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import type { CustomList } from '../types';
import {
  dateChoices, defaultTaskFilter, isFilterActive, priorityChoices, statusChoices, type TaskFilterState,
} from '../features/tasks/taskFilters';

const chipBase = 'max-w-full truncate px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap border active:scale-[0.97] transition-all';
const chipOn = 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)] border-transparent';
const chipOff = 'text-[color:var(--text-secondary)] border-[color:var(--border-hairline)] hover:bg-[color:var(--surface-hover)]';
const SUMMARY_LIMIT = 3;

interface Props {
  filter: TaskFilterState;
  onChange: (filter: TaskFilterState) => void;
  tagLabels: string[];
  tagColors?: Record<string, string>;
  lists: CustomList[];
  /** Number of tasks matching the current filter, shown on the collapsed summary bar. */
  matchCount?: number;
  defaultCollapsed?: boolean;
}

/** Labels of every non-default condition, in display order (drives the collapsed one-line summary). */
export function filterSummary(filter: TaskFilterState, lists: CustomList[]): string[] {
  const labelOf = <T extends string>(choices: { id: T; label: string }[], id: T) => choices.find((choice) => choice.id === id)?.label ?? id;
  const out: string[] = [];
  if (filter.status !== defaultTaskFilter.status) out.push(labelOf(statusChoices, filter.status));
  if (filter.date !== 'all') out.push(labelOf(dateChoices, filter.date));
  if (filter.priority !== 'all') out.push(t('tasks.priorityFilterSummary', { priority: labelOf(priorityChoices, filter.priority) }));
  if (filter.list !== 'all') out.push(filter.list === 'inbox' ? t('tasks.inbox') : lists.find((list) => list.id === filter.list)?.name ?? filter.list);
  out.push(...filter.tags);
  return out;
}

function Row({ label, scroll, children }: { label: string; scroll?: boolean; children: ReactNode }) {
  return <div className='flex items-start gap-2'>
    <span className='w-9 shrink-0 pt-1 text-11 font-medium text-[color:var(--text-muted)]'>{label}</span>
    <div className={`flex min-w-0 flex-1 flex-wrap gap-1 ${scroll ? 'max-h-[4.75rem] overflow-y-auto overscroll-contain' : ''}`}>{children}</div>
  </div>;
}

function Chip({ active, color, onClick, children }: { active: boolean; color?: string; onClick: () => void; children: ReactNode }) {
  return <button type='button' aria-pressed={active} onClick={onClick} className={`${chipBase} ${active ? chipOn : chipOff}`}>
    {color && <span aria-hidden='true' className='mr-1.5 inline-block size-1.5 rounded-full align-middle' style={{ backgroundColor: color }} />}
    {children}
  </button>;
}

export function TaskFilterBar({ filter, onChange, tagLabels, tagColors = {}, lists, matchCount, defaultCollapsed = true }: Props) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const set = (patch: Partial<TaskFilterState>) => onChange({ ...filter, ...patch });
  const toggleTag = (tag: string) => set({
    tags: filter.tags.includes(tag) ? filter.tags.filter((item) => item !== tag) : [...filter.tags, tag],
  });
  const chips = filterSummary(filter, lists);
  const active = isFilterActive(filter);
  return <section aria-label={t('tasks.taskFilters')} className='mb-3 rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] shadow-[var(--card-shadow)]'>
    <div className='flex items-center gap-2 px-3 py-2'>
      <button type='button' aria-expanded={!collapsed} aria-label={collapsed ? t('tasks.expandFilters') : t('tasks.collapseFilters')} onClick={() => setCollapsed((value) => !value)}
        className='flex min-w-0 flex-1 items-center gap-2 text-left'>
        <SlidersHorizontal className='h-3.5 w-3.5 shrink-0 text-[color:var(--text-muted)]' aria-hidden='true' />
        <span className='flex min-w-0 flex-1 items-center gap-1 overflow-hidden'>
          {chips.length ? <>
            {chips.slice(0, SUMMARY_LIMIT).map((chip) => <span key={chip} data-summary-chip className='max-w-[7rem] shrink-0 truncate rounded-md bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-1.5 py-0.5 text-11 font-medium text-[color:var(--accent)]'>{chip}</span>)}
            {chips.length > SUMMARY_LIMIT && <span className='shrink-0 text-11 text-[color:var(--text-muted)]'>+{chips.length - SUMMARY_LIMIT}</span>}
          </> : <span className='truncate text-xs text-[color:var(--text-muted)]'>{t('tasks.allTasks')}</span>}
        </span>
        {matchCount !== undefined && <span className='shrink-0 text-11 tabular-nums text-[color:var(--text-muted)]'>{t('tasks.filterMatchCount', { count: matchCount })}</span>}
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[color:var(--text-secondary)] transition-transform ${collapsed ? '' : 'rotate-180'}`} aria-hidden='true' />
      </button>
      {active && <button type='button' onClick={() => onChange(defaultTaskFilter)}
        className='shrink-0 rounded-md px-1.5 py-0.5 text-11 font-medium text-[color:var(--accent)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all'>{t('tasks.resetFilters')}</button>}
    </div>
    {!collapsed && <div className='grid gap-2 border-t border-[color:var(--border-hairline)] px-3 py-2.5'>
      <Row label={t('tasks.date')}>{dateChoices.map(({ id, label }) =>
        <Chip key={id} active={filter.date === id} onClick={() => set({ date: id })}>{label}</Chip>)}</Row>
      <Row label={t('tasks.priority')}>{priorityChoices.map(({ id, label }) =>
        <Chip key={id} active={filter.priority === id} onClick={() => set({ priority: id })}>{label}</Chip>)}</Row>
      <Row label={t('tasks.tags')} scroll>{tagLabels.length ? <>
        <Chip active={!filter.tags.length} onClick={() => set({ tags: [] })}>{t('tasks.all')}</Chip>
        {tagLabels.map((tag) => <Chip key={tag} active={filter.tags.includes(tag)} color={tagColors[tag]} onClick={() => toggleTag(tag)}>{tag}</Chip>)}
      </> : <span className='py-1 text-xs text-[color:var(--text-muted)]'>{t('tasks.noTagsFilter')}</span>}</Row>
      <Row label={t('tasks.list')} scroll>
        <Chip active={filter.list === 'all'} onClick={() => set({ list: 'all' })}>{t('tasks.all')}</Chip>
        <Chip active={filter.list === 'inbox'} onClick={() => set({ list: 'inbox' })}>{t('tasks.inbox')}</Chip>
        {lists.map((list) => <Chip key={list.id} active={filter.list === list.id} color={list.color} onClick={() => set({ list: list.id })}>{list.name}</Chip>)}
      </Row>
      <Row label={t('tasks.status')}>{statusChoices.map(({ id, label }) =>
        <Chip key={id} active={filter.status === id} onClick={() => set({ status: id })}>{label}</Chip>)}</Row>
    </div>}
  </section>;
}
