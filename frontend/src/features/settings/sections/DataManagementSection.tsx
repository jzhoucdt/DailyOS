import { Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { useI18n } from '../../../i18n';
import { ApiError } from '../../../lib/apiClient';
import { apiClient, syncEngine } from '../../../runtime';
import { messageFor } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, primaryButton, useIconScale } from '../styles';

interface ImportResult {
  imported: number;
  skipped: number;
}

export function DataManagementSection() {
  const { t } = useI18n();
  const iconSize = 15 * useIconScale();
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult>();
  const [error, setError] = useState<string>();

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || busy) return;
    setResult(undefined);
    setError(undefined);
    if (!file.name.toLowerCase().endsWith('.csv') || !file.size) {
      setError(t('settings.import.invalid'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(t('settings.import.limit'));
      return;
    }

    setBusy(true);
    const body = new FormData();
    body.set('file', file);
    try {
      const counts = await apiClient.request<ImportResult>('/api/v1/import/ticktick-csv', { method: 'POST', body });
      setResult(counts);
      try {
        await syncEngine.refreshSnapshot();
      } catch {
        setError(t('settings.import.syncPending'));
      }
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 400) setError(t('settings.import.invalid'));
      else if (reason instanceof ApiError && reason.status === 413) setError(t('settings.import.limit'));
      else if (reason instanceof Error && reason.name === 'TimeoutError') setError(t('settings.import.timeout'));
      else setError(t('settings.import.failed', { message: messageFor(reason) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard id='ticktick-import-heading' title={t('settings.import.title')}>
      <input ref={picker} hidden type='file' accept='.csv,text/csv' disabled={busy}
        aria-label={t('settings.import.action')} onChange={(event) => void importFile(event)} />
      <button type='button' className={`${primaryButton} max-w-full`} disabled={busy} aria-busy={busy}
        onClick={() => picker.current?.click()}>
        <Upload size={iconSize} className='shrink-0' aria-hidden />
        <span className='whitespace-normal'>{t(busy ? 'settings.import.busy' : 'settings.import.action')}</span>
      </button>
      {result && <p role='status' className={caption}>{t('settings.import.result', { imported: result.imported, skipped: result.skipped })}</p>}
      {error && <p role='alert' className={`${caption} wrap-anywhere`}>{error}</p>}
    </SettingsCard>
  );
}
