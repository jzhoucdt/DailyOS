import { ChevronLeft } from 'lucide-react';
import type { Ref } from 'react';
import { caption, focusRing, minTap, useIconScale } from '../styles';

export function SettingsDetailHeader({ title, description, showBack, onBack, headingRef }: {
  title: string;
  description?: string;
  showBack: boolean;
  onBack: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const iconScale = useIconScale();
  return (
    <header className='flex items-center gap-1 pb-3'>
      {showBack && (
        <button type='button' aria-label='返回设置列表' onClick={onBack}
          className={`-ml-2 inline-grid shrink-0 place-items-center rounded-xl text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] ${minTap} ${focusRing}`}>
          <ChevronLeft size={22 * iconScale} aria-hidden />
        </button>
      )}
      <div className='grid min-w-0 gap-0.5'>
        <h2 ref={headingRef} tabIndex={-1} className='truncate text-lg font-semibold tracking-tight text-[color:var(--text-primary)] focus:outline-none'>{title}</h2>
        {!showBack && description && <p className={caption}>{description}</p>}
      </div>
    </header>
  );
}
