import { useI18n } from '../i18n';
import { useState, type FormEvent } from 'react';
import { ColorPicker } from './ColorPicker';
import { HalfSheet } from './HalfSheet';

interface Props {
  open: boolean;
  /** When set, the dialog edits an existing tag instead of creating one. */
  initial?: { name: string; color: string | null };
  onSave: (name: string, colorHex: string) => void | Promise<void>;
  onClose: () => void;
}

export const TAG_SWATCHES = ['#5A4FD8', '#2DBE60', '#F59E0B', '#E54D42', '#8E7CC3', '#548F99', '#B07D9A', '#9A8F6E'];

export function AddTagDialog({ open, initial, onSave, onClose }: Props) {
  const { t } = useI18n();
  const title = initial ? t('tasks.editTag') : t('tasks.addTag');
  return (
    <HalfSheet open={open} onDismiss={onClose} title={title} placement="bottom">
      <TagForm title={title} initial={initial} onSave={onSave} onClose={onClose} />
    </HalfSheet>
  );
}

function TagForm({ title, initial, onSave, onClose }: Omit<Props, 'open'> & { title: string }) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name.replace(/^#+/, '') ?? '');
  const [color, setColor] = useState(initial?.color ?? TAG_SWATCHES[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = name.replace(/^#+/, '').trim();
    if (!clean || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(clean, color);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : t('tasks.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="px-5 pt-2 pb-5 space-y-4">
      <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{title}</h2>
      <label className="block space-y-1.5">
        <span className="text-xs text-[color:var(--text-secondary)]">{t('tasks.name')}</span>
        <input data-sheet-autofocus type="text" value={name} maxLength={24} onChange={(event) => setName(event.target.value)}
          placeholder={t('tasks.tagNamePlaceholder')} aria-label={t('tasks.tagName')}
          className="w-full rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-3 py-2 text-13-5 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors" />
      </label>
      <div className="space-y-1.5">
        <span className="text-xs text-[color:var(--text-secondary)]">{t('tasks.color')}</span>
        <ColorPicker value={color} onChange={setColor} label={t('tasks.tagColor')} />
      </div>
      {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">{t('tasks.close')}</button>
        <button type="submit" disabled={!name.replace(/^#+/, '').trim() || busy} className="px-3.5 py-1.5 rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] active:scale-[0.97] transition-all">{t('tasks.save')}</button>
      </div>
    </form>
  );
}
