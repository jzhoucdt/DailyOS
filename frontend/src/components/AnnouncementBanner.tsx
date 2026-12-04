import { Info, TriangleAlert, Wrench, X, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { dismissAnnouncement, readDismissedAnnouncements, type Announcement, type AnnouncementLevel } from '../lib/announcements';

const levels: Record<AnnouncementLevel, { icon: LucideIcon; tone: string }> = {
  info: {
    icon: Info,
    tone: 'border-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_8%,var(--surface))]',
  },
  warning: {
    icon: TriangleAlert,
    tone: 'border-[#C5A66A]/40 bg-[#C5A66A]/10',
  },
  maintenance: {
    icon: Wrench,
    tone: 'border-[color:color-mix(in_srgb,var(--priority-high)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--priority-high)_8%,var(--surface))]',
  },
};

/** Non-intrusive top notices. Only dismissible items get a close button; dismissals last for the browser session. */
export function AnnouncementBanner({ announcements }: { announcements: readonly Announcement[] }) {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(readDismissedAnnouncements);
  const visible = announcements.filter((item) => !(item.dismissible && dismissed.has(item.id)));
  if (!visible.length) return null;

  return (
    <div className='grid w-full gap-1.5' data-testid='announcement-banner'>
      {visible.map((item) => {
        const { icon: Icon, tone } = levels[item.level] ?? levels.info;
        return (
          <div key={item.id} role='status' data-level={item.level}
            className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 text-xs ${tone}`}>
            <Icon className='mt-0.5 size-4 shrink-0 text-[color:var(--text-secondary)]' aria-hidden />
            <p className='min-w-0 flex-1 leading-relaxed text-[color:var(--text-primary)]'>
              <strong className='font-semibold'>{item.title}</strong>
              {item.message && <span className='ml-1.5 text-[color:var(--text-secondary)]'>{item.message}</span>}
            </p>
            {item.dismissible && (
              <button type='button' aria-label={t('views.common.close')} title={t('views.common.close')}
                className='shrink-0 rounded-md p-0.5 text-[color:var(--text-muted)] transition-colors hover:text-[color:var(--text-primary)]'
                onClick={() => setDismissed(dismissAnnouncement(item.id))}>
                <X className='size-4' aria-hidden />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
