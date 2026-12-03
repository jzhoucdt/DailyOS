import { useI18n } from '../../i18n';
import { useState } from 'react';
import { X } from 'lucide-react';
import { HalfSheet } from '../../components/HalfSheet';
import type { StatsWidgetConfig, StatsWidgetType } from '../../types/domain';
import { METRICS, PALETTE, TYPE_LABEL, automaticWidgetTitle, hasAutomaticWidgetTitle } from './statsCanvas';

interface Props {
  widget: StatsWidgetConfig | null;
  onSave: (widget: StatsWidgetConfig) => void;
  onDismiss: () => void;
}

const caption = 'text-xs font-medium text-[color:var(--text-secondary)]';
const field = 'w-full px-3 py-2 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-sm text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--accent)]';
const chip = (on: boolean) => `px-3 py-1.5 rounded-full text-xs transition-colors ${on ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]' : 'bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]'}`;

export function StatsWidgetEditor({ widget, onSave, onDismiss }: Props) {
  const { t } = useI18n();
  return (
    <HalfSheet open={widget !== null} onDismiss={onDismiss} title={t('views.stats.configureChart')} placement="bottom" initialFocus={false}>
      {widget && <EditorForm key={widget.id} widget={widget} onSave={onSave} onCancel={onDismiss} />}
    </HalfSheet>
  );
}

function EditorForm({ widget, onSave, onCancel }: { widget: StatsWidgetConfig; onSave: Props['onSave']; onCancel: () => void }) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<StatsWidgetConfig>(widget);
  const [usesAutomaticTitle, setUsesAutomaticTitle] = useState(() => hasAutomaticWidgetTitle(widget));
  const patch = (next: Partial<StatsWidgetConfig>) => setDraft((current) => ({ ...current, ...next }));

  const changeType = (type: StatsWidgetType) => {
    const metric = METRICS[type].some((item) => item.key === draft.metric) ? draft.metric : METRICS[type][0]!.key;
    const { range: _range, ...rest } = draft;
    setDraft({ ...rest, type, metric, ...(type === 'bar' ? { range: draft.range ?? 7 } : {}) });
  };

  const save = () => {
    onSave({ ...draft, title: usesAutomaticTitle || !draft.title.trim() ? automaticWidgetTitle(draft) : draft.title.trim() });
    onCancel();
  };

  return (
    <div className="px-5 pt-3 pb-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-[color:var(--text-primary)]">{t('views.stats.configureChart')}</h2>
        <button type="button" onClick={onCancel} aria-label={t('views.common.close')} className="p-1 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"><X className="w-4 h-4" /></button>
      </div>
      <div className="space-y-1.5">
        <div className={caption}>{t('views.stats.title')}</div>
        <input type="text" value={usesAutomaticTitle ? automaticWidgetTitle(draft, locale) : draft.title} maxLength={40} onChange={(event) => {
          setUsesAutomaticTitle(false);
          patch({ title: event.target.value });
        }} aria-label={t('views.stats.chartTitle')} className={field} />
      </div>
      <div className="space-y-1.5">
        <div className={caption}>{t('views.stats.chartType')}</div>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(TYPE_LABEL) as StatsWidgetType[]).map((type) => (
            <button key={type} type="button" aria-pressed={draft.type === type} onClick={() => changeType(type)} className={chip(draft.type === type)}>{t(TYPE_LABEL[type])}</button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <div className={caption}>{t('views.stats.metric')}</div>
        <div className="flex flex-wrap gap-2">
          {METRICS[draft.type].map((item) => (
            <button key={item.key} type="button" aria-pressed={draft.metric === item.key} onClick={() => patch({ metric: item.key })} className={chip(draft.metric === item.key)}>{t(item.labelKey)}</button>
          ))}
        </div>
      </div>
      {draft.type === 'bar' && (
        <div className="space-y-1.5">
          <div className={caption}>{t('views.stats.range')}</div>
          <div className="flex gap-2">
            {([7, 14] as const).map((days) => <button key={days} type="button" aria-pressed={draft.range === days} onClick={() => patch({ range: days })} className={chip(draft.range === days)}>{t('views.stats.lastDays', { count: days })}</button>)}
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <div className={caption}>{t('views.common.color')}</div>
        <div className="flex items-center gap-2.5">
          {PALETTE.map((item) => (
            <button key={item.hex} type="button" title={t(item.labelKey)} aria-label={t(item.labelKey)} aria-pressed={draft.color === item.hex} onClick={() => patch({ color: item.hex })}
              className={`w-6 h-6 rounded-full transition-transform ${draft.color === item.hex ? 'scale-110 ring-2 ring-offset-2 ring-[color:var(--accent)] dark:ring-offset-[#17181B]' : ''}`} style={{ backgroundColor: item.hex }} />
          ))}
          <label className="ml-1 inline-flex items-center gap-1.5 text-xs text-[color:var(--text-secondary)]">
            {t('views.stats.custom')}<input type="color" value={draft.color} onChange={(e) => patch({ color: e.target.value })} aria-label={t('views.stats.customColor')} className="w-7 h-7 rounded-lg border-0 bg-transparent p-0 cursor-pointer" />
          </label>
        </div>
      </div>
      <div className="space-y-1.5">
        <div className={caption}>{t('views.stats.width')}</div>
        <div className="flex gap-2">
          <button type="button" aria-pressed={draft.span === 1} onClick={() => patch({ span: 1 })} className={chip(draft.span === 1)}>{t('views.stats.oneColumn')}</button>
          <button type="button" aria-pressed={draft.span === 2} onClick={() => patch({ span: 2 })} className={chip(draft.span === 2)}>{t('views.stats.twoColumns')}</button>
        </div>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="px-4 py-2 rounded-xl text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]">{t('views.common.cancel')}</button>
        <button type="button" onClick={save} className="px-5 py-2 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium active:scale-[0.97]">{t('views.common.save')}</button>
      </div>
    </div>
  );
}
