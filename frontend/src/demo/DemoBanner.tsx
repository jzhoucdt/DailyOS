import { FlaskConical, Globe, Monitor, RotateCcw, Smartphone, Star } from 'lucide-react';
import { useState } from 'react';
import { useI18n, type ResolvedLocale } from '../i18n';

interface DemoBannerProps {
  mobilePreview: boolean;
  onTogglePreview: () => void;
  onReset: (locale: ResolvedLocale) => Promise<void>;
  onSwitchLanguage: (locale: ResolvedLocale) => Promise<void>;
}

export function DemoBanner({ mobilePreview, onTogglePreview, onReset, onSwitchLanguage }: DemoBannerProps) {
  const { isZh, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const action = 'min-h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2 font-medium hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[color:var(--accent)] disabled:opacity-50';
  const star = isZh ? '在 GitHub 点星' : 'Star on GitHub';
  const PreviewIcon = mobilePreview ? Monitor : Smartphone;
  const mobileLabel = isZh ? '手机预览' : 'Mobile';
  const desktopLabel = isZh ? '桌面视图' : 'Desktop';

  async function changeWorkspace(run: () => void | Promise<void>) {
    setBusy(true);
    setError(false);
    try {
      await run();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shrink-0 border-b border-[color:var(--border-hairline)] bg-[color:var(--surface-subtle)] pt-[env(safe-area-inset-top)] text-xs text-[color:var(--text-secondary)]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1 sm:px-4">
        <p className="flex min-h-7 items-center gap-2 font-medium">
          <FlaskConical size={14} className="shrink-0 text-[color:var(--accent)]" aria-hidden />
          {isZh ? '交互式演示 · 数据仅保存在本地' : 'Interactive Demo · Data stays in your browser'}
        </p>
        <div className="flex flex-wrap items-center gap-x-1">
          <a className={`inline-flex ${action}`} href="https://github.com/jzhoucdt/DailyOS" target="_blank" rel="noopener noreferrer">
            <Star size={14} className="text-[color:var(--accent)]" aria-hidden />{star}
          </a>
          <button type="button" className={`hidden md:inline-flex ${action}`} disabled={busy} onClick={onTogglePreview}>
            <PreviewIcon size={14} aria-hidden />{mobilePreview ? desktopLabel : mobileLabel}
          </button>
          <button type="button" className={`inline-flex ${action}`} disabled={busy} onClick={() => void changeWorkspace(() => onReset(locale))}>
            <RotateCcw size={14} aria-hidden />{isZh ? '重置数据' : 'Reset Demo'}
          </button>
          <button type="button" className={`inline-flex ${action}`} disabled={busy} onClick={() => void changeWorkspace(() => onSwitchLanguage(isZh ? 'en-US' : 'zh-CN'))} aria-label={isZh ? 'Switch to English' : '切换至中文'}>
            <Globe size={14} aria-hidden />{isZh ? 'EN' : '中文'}
          </button>
        </div>
        {error && <p role="alert" className="w-full py-1 text-[color:var(--priority-high)]">{isZh ? '无法更新演示数据，请重试。' : 'Could not update the demo. Try again.'}</p>}
      </div>
    </div>
  );
}
