import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cardClass, heading, subtleIcon, useIconScale } from '../styles';

export function SettingsCard({ id, icon: Icon, title, children }: {
  id: string;
  icon?: LucideIcon;
  title?: string;
  children: ReactNode;
}) {
  const iconScale = useIconScale();
  return (
    <section className={cardClass} aria-labelledby={title ? id : undefined}>
      {title && (
        <div className='flex items-center gap-2.5'>
          {Icon && <span className={subtleIcon}><Icon size={17 * iconScale} aria-hidden /></span>}
          <h3 id={id} className={heading}>{title}</h3>
        </div>
      )}
      {children}
    </section>
  );
}
