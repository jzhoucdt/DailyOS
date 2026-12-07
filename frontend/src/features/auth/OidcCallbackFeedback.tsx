import { useI18n, type MessageKey } from '../../i18n';

export function OidcCallbackFeedback({ error, pending }: { error?: MessageKey; pending?: boolean }) {
  const { t } = useI18n();
  if (error) return <p role="alert" className="text-xs leading-relaxed text-[color:var(--priority-high)]">{t(error)}</p>;
  if (pending) return <p role="status" className="text-xs text-[color:var(--text-secondary)]">{t('auth.oidcCompleting')}</p>;
  return null;
}
