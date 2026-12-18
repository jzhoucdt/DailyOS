import { useI18n } from '../i18n';
import { Check, Copy, X } from 'lucide-react';
import { useState } from 'react';
import { openDownloadUrl } from '../lib/appUpdater';
import { useVersionCheck } from '../lib/useVersionCheck';
import { describeVersion } from '../lib/versionMessages';
import { copyText, dismissHint, isHintDismissed, type VersionState } from '../lib/versionStatus';

/**
 * Non-blocking, per-version dismissible version hint. `only` limits which states may show
 * (the private edition keeps its own auto-updater dialog for the upgrade states).
 */
export function VersionHintBanner({ only, serverOnly = false, bottomClass = 'bottom-5' }: { only?: readonly VersionState[]; serverOnly?: boolean; bottomClass?: string }) {
  const { t } = useI18n();
  const { result } = useVersionCheck(true, serverOnly);
  const [hidden, setHidden] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [failedLink, setFailedLink] = useState<string | null>(null);
  const notice = describeVersion(result);
  if (!notice || (only && !only.includes(notice.state)) || hidden === notice.id || isHintDismissed(notice.id)) return null;

  const close = () => { dismissHint(notice.id); setHidden(notice.id); };
  const copy = async () => {
    if (!notice.copyCommand || !(await copyText(notice.copyCommand))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };
  const openLink = async () => {
    if (notice.linkUrl) setFailedLink(await openDownloadUrl(notice.linkUrl) ? null : notice.id);
  };
  const action = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] active:scale-[0.97] transition-all';

  return (
    <div role="status" aria-label={t('views.version.notice')} className={`fixed z-[60] left-4 w-[min(26rem,calc(100%-2rem))] rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-3.5 shadow-[var(--card-shadow)] animate-fade-in ${bottomClass}`}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-[color:var(--text-primary)]">{notice.message}</p>
        <button type="button" aria-label={t('views.common.close')} className="shrink-0 p-0.5 rounded-md text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] transition-colors" onClick={close}><X className="w-4 h-4" /></button>
      </div>
      {(notice.copyCommand || notice.linkUrl) && <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {notice.copyCommand && <button type="button" className={action} onClick={() => void copy()}>{copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copied ? t('views.version.copied') : t('views.version.copyUpgrade')}</button>}
        {notice.linkUrl && <button type="button" className={action} onClick={() => void openLink()}>{notice.linkLabel}</button>}
      </div>}
      {failedLink === notice.id && <p className="mt-2 text-xs text-[color:var(--text-secondary)]">{t('settings.updater.linkFailed')}</p>}
    </div>
  );
}
