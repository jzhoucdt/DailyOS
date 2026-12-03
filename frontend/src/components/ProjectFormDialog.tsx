import { useI18n } from '../i18n';
import { useState, type FormEvent } from 'react';
import { ColorPicker } from './ColorPicker';
import { HalfSheet } from './HalfSheet';

export interface ProjectPlacement {
  isFolder: boolean;
  parentId: string | null;
}

interface Props {
  open: boolean;
  /** When set, the dialog edits an existing list instead of creating one. */
  initial?: { name: string; color: string | null } & Partial<ProjectPlacement>;
  folders?: { id: string; name: string }[];
  onSave: (name: string, colorHex: string, placement?: ProjectPlacement) => void | Promise<void>;
  onClose: () => void;
}

export function ProjectFormDialog({ open, initial, folders, onSave, onClose }: Props) {
  const { t } = useI18n();
  const title = initial ? t('tasks.editList') : t('tasks.addList');
  return (
    <HalfSheet open={open} onDismiss={onClose} title={title} placement='bottom'>
      <ProjectForm title={title} initial={initial} folders={folders} onSave={onSave} onClose={onClose} />
    </HalfSheet>
  );
}

function ProjectForm({ title, initial, folders, onSave, onClose }: Omit<Props, 'open'> & { title: string }) {
  const { t, isZh } = useI18n();
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? '#5A4FD8');
  const [isFolder, setIsFolder] = useState(initial?.isFolder ?? false);
  const [parentId, setParentId] = useState(initial?.parentId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError('');
    try {
      if (folders) await onSave(clean, color, { isFolder, parentId: parentId || null });
      else await onSave(clean, color);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : t('tasks.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className='px-5 pt-2 pb-5 space-y-4'>
      <h2 className='text-sm font-semibold text-[color:var(--text-primary)]'>{title}</h2>
      <label className='block space-y-1.5'>
        <span className='text-xs text-[color:var(--text-secondary)]'>{t('tasks.name')}</span>
        <input data-sheet-autofocus type='text' value={name} maxLength={24} onChange={(event) => setName(event.target.value)}
          placeholder={t('tasks.listNamePlaceholder')} aria-label={t('tasks.listName')}
          className='w-full rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-3 py-2 text-13-5 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors' />
      </label>
      {folders && <div className='grid gap-3 text-xs text-[color:var(--text-secondary)]'>
        <label className='flex items-center gap-2'>
          <input type='checkbox' checked={isFolder} onChange={(event) => setIsFolder(event.target.checked)} />
          {isZh ? '文件夹' : 'Folder'}
        </label>
        <label className='grid gap-1.5'>
          {isZh ? '上级文件夹' : 'Parent folder'}
          <select className='w-full rounded-lg border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] px-2.5 py-2' value={parentId} onChange={(event) => setParentId(event.target.value)}>
            <option value=''>{isZh ? '无' : 'None'}</option>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select>
        </label>
      </div>}
      <div className='space-y-1.5'>
        <span className='text-xs text-[color:var(--text-secondary)]'>{t('tasks.color')}</span>
        <ColorPicker value={color} onChange={setColor} label={t('tasks.listColor')} />
      </div>
      {error && <p role='alert' className='text-xs text-[color:var(--priority-high)]'>{error}</p>}
      <div className='flex justify-end gap-2'>
        <button type='button' onClick={onClose} className='px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors'>{t('tasks.close')}</button>
        <button type='submit' disabled={!name.trim() || busy} className='px-3.5 py-1.5 rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] active:scale-[0.97] transition-all'>{t('tasks.save')}</button>
      </div>
    </form>
  );
}
