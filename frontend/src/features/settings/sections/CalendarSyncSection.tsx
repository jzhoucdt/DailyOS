import { Copy, Download, Link2, RefreshCw, Server, Trash2, Upload } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useI18n } from '../../../i18n';
import { apiClient } from '../../../runtime';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, dangerButton, input, primaryButton, quietButton, useIconScale } from '../styles';

interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

interface FeedStatus {
  active: boolean;
  created_at: string | null;
}

interface CreatedFeed {
  feed_path: string;
  created_at: string;
}

const feedTokenPath = '/api/v1/calendar/feed-token';

export function CalendarSyncSection({ notify }: { notify: SettingsResult }) {
  const { t } = useI18n();
  const iconSize = 15 * useIconScale();
  const caldavUrl = `${window.location.origin}/caldav/`;
  const [file, setFile] = useState<File>();
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult>();
  const [exporting, setExporting] = useState(false);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>();
  const [feedStatusFailed, setFeedStatusFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [feedBusy, setFeedBusy] = useState(false);
  const [feedUrl, setFeedUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiClient.request<FeedStatus>(feedTokenPath, { signal: controller.signal })
      .then((status) => { if (!controller.signal.aborted) setFeedStatus(status); })
      .catch(() => { if (!controller.signal.aborted) setFeedStatusFailed(true); });
    return () => controller.abort();
  }, [loadAttempt]);

  async function importCalendar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || importing) return;
    setImporting(true);
    setImportResult(undefined);
    const body = new FormData();
    body.set('file', file);
    try {
      setImportResult(await apiClient.request<ImportResult>('/api/v1/calendar/import-ics', { method: 'POST', body }));
    } catch (error) {
      notify(t('settings.calendarSync.importFailed', { message: messageFor(error) }));
    } finally {
      setImporting(false);
    }
  }

  async function exportCalendar() {
    setExporting(true);
    try {
      const blob = await apiClient.requestBlob('/api/v1/calendar/export.ics');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'dailyos.ics';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      notify(t('settings.calendarSync.exportFailed', { message: messageFor(error) }));
    } finally {
      setExporting(false);
    }
  }

  async function generateFeed() {
    setFeedBusy(true);
    try {
      const feed = await apiClient.request<CreatedFeed>(feedTokenPath, { method: 'POST' });
      setFeedStatus({ active: true, created_at: feed.created_at });
      setFeedUrl(`${window.location.origin}${feed.feed_path}`);
      setCopiedUrl('');
    } catch (error) {
      notify(t('settings.calendarSync.generateFailed', { message: messageFor(error) }));
    } finally {
      setFeedBusy(false);
    }
  }

  async function revokeFeed() {
    setFeedBusy(true);
    try {
      await apiClient.request(feedTokenPath, { method: 'DELETE' });
      setFeedStatus({ active: false, created_at: null });
      setFeedUrl('');
      setCopiedUrl('');
    } catch (error) {
      notify(t('settings.calendarSync.revokeFailed', { message: messageFor(error) }));
    } finally {
      setFeedBusy(false);
    }
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
    } catch {
      notify(t('settings.calendarSync.copyFailed'));
    }
  }

  return (
    <>
      <SettingsCard id='calendar-caldav-heading' title={t('settings.calendarSync.caldavTitle')} icon={Server}>
        <input className={input} aria-label={t('settings.calendarSync.caldavUrl')} readOnly value={caldavUrl}
          onFocus={(event) => event.currentTarget.select()} />
        <button type='button' className={quietButton} onClick={() => void copyUrl(caldavUrl)}>
          <Copy size={iconSize} aria-hidden />
          {t(copiedUrl === caldavUrl ? 'settings.calendarSync.copied' : 'settings.calendarSync.caldavCopy')}
        </button>
        <p className={caption}>{t('settings.calendarSync.caldavClients')}</p>
        <p className={caption}>{t('settings.calendarSync.caldavCredentials')}</p>
      </SettingsCard>
      <SettingsCard id='calendar-import-heading' title={t('settings.calendarSync.importTitle')} icon={Upload}>
        <form className='grid gap-2' onSubmit={(event) => void importCalendar(event)}>
          <input type='file' className={input} accept='.ics,text/calendar' aria-label={t('settings.calendarSync.file')}
            disabled={importing} onChange={(event) => {
              setFile(event.target.files?.[0]);
              setImportResult(undefined);
            }} />
          <button type='submit' className={primaryButton} disabled={!file || importing}>
            <Upload size={iconSize} aria-hidden />{t(importing ? 'settings.calendarSync.importing' : 'settings.calendarSync.import')}
          </button>
        </form>
        {importResult && (
          <div className={caption} role='status'>
            <p>{t('settings.calendarSync.importResult', {
              created: importResult.created, updated: importResult.updated, skipped: importResult.skipped,
            })}</p>
            {importResult.warnings.length > 0 && (
              <>
                <p className='mt-2 font-medium'>{t('settings.calendarSync.warnings')}</p>
                <ul className='list-disc ps-4 wrap-anywhere'>
                  {importResult.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
                </ul>
              </>
            )}
          </div>
        )}
      </SettingsCard>
      <SettingsCard id='calendar-export-heading' title={t('settings.calendarSync.exportTitle')} icon={Download}>
        <button type='button' className={quietButton} disabled={exporting} onClick={() => void exportCalendar()}>
          <Download size={iconSize} aria-hidden />{t(exporting ? 'settings.calendarSync.exporting' : 'settings.calendarSync.export')}
        </button>
      </SettingsCard>
      <SettingsCard id='calendar-feed-heading' title={t('settings.calendarSync.feedTitle')} icon={Link2}>
        {feedStatusFailed ? (
          <div className='flex flex-wrap items-center gap-2'>
            <p className={caption} role='alert'>{t('settings.calendarSync.statusFailed')}</p>
            <button type='button' className={quietButton} onClick={() => {
              setFeedStatusFailed(false);
              setLoadAttempt((attempt) => attempt + 1);
            }}>{t('settings.security.retry')}</button>
          </div>
        ) : feedStatus ? (
          <>
            <p className={caption} role='status'>
              {feedStatus.active && feedStatus.created_at
                ? t('settings.calendarSync.feedActiveSince', { date: dateLabel(feedStatus.created_at) })
                : t(feedStatus.active ? 'settings.calendarSync.feedActive' : 'settings.calendarSync.feedInactive')}
            </p>
            {feedUrl && (
              <div className='grid gap-2'>
                <p className={caption}>{t('settings.calendarSync.linkNotice')}</p>
                <input className={input} aria-label={t('settings.calendarSync.link')} readOnly value={feedUrl}
                  onFocus={(event) => event.currentTarget.select()} />
                <button type='button' className={quietButton} disabled={feedBusy} onClick={() => void copyUrl(feedUrl)}>
                  <Copy size={iconSize} aria-hidden />{t(copiedUrl === feedUrl ? 'settings.calendarSync.copied' : 'settings.calendarSync.copy')}
                </button>
              </div>
            )}
            <div className='flex flex-wrap gap-2' aria-busy={feedBusy}>
              <button type='button' className={quietButton} disabled={feedBusy} onClick={() => void generateFeed()}>
                {feedStatus.active ? <RefreshCw size={iconSize} aria-hidden /> : <Link2 size={iconSize} aria-hidden />}
                {t(feedStatus.active ? 'settings.calendarSync.reset' : 'settings.calendarSync.generate')}
              </button>
              {feedStatus.active && (
                <button type='button' className={dangerButton} disabled={feedBusy} onClick={() => void revokeFeed()}>
                  <Trash2 size={iconSize} aria-hidden />{t('settings.calendarSync.revoke')}
                </button>
              )}
            </div>
          </>
        ) : <p className={caption} role='status'>{t('settings.summary.loading')}</p>}
      </SettingsCard>
    </>
  );
}
