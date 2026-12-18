import { useI18n } from '../../../i18n';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { APP_VERSION, checkLatestRelease, compareSemver, detectUpdatePlatform, openDownloadUrl, openUpdateDownload, type ReleaseInfo } from '../../../lib/appUpdater';
import { useVersionCheck } from '../../../lib/useVersionCheck';
import { describeServer, describeVersion } from '../../../lib/versionMessages';
import { copyText } from '../../../lib/versionStatus';
import { apiClient } from '../../../runtime';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, heading, primaryButton, quietButton, subsection } from '../styles';

export function AboutSection({ notify, onUpdateFound }: { notify: SettingsResult; onUpdateFound?: (version: string | null) => void }) {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [upToDate, setUpToDate] = useState(false);
  const [offline, setOffline] = useState(false);
  const [opening, setOpening] = useState(false);
  const [copied, setCopied] = useState(false);
  const versions = useVersionCheck(true, true);
  const described = describeVersion(versions.result);
  const notice = described?.state === 'client-ahead' ? described : null;
  const serverLabel = describeServer(versions.result);

  async function check() {
    setChecking(true);
    setUpToDate(false);
    setOffline(false);
    try {
      // Manual check bypasses the 24h cache.
      const next = await versions.refresh();
      setOffline(next.offline);
      if (next.state === 'server-upgrade' && next.latest) onUpdateFound?.(next.latest.version);
      const platform = detectUpdatePlatform() ?? 'windows';
      const latest = await checkLatestRelease(apiClient.resolveUrl('').href, platform);
      if (latest && compareSemver(latest.version, APP_VERSION) > 0) {
        setRelease(latest);
        onUpdateFound?.(latest.version.replace(/^v/i, ''));
        notify(t('settings.about.updateFound', { version: latest.version.replace(/^v/i, '') }));
      } else {
        setRelease(null);
        if (next.state !== 'server-upgrade') onUpdateFound?.(null);
        setUpToDate(true);
      }
    } catch (error) { notify(t('settings.about.checkError', { message: messageFor(error) })); }
    finally { setChecking(false); }
  }
  async function openUpdate() {
    if (!release) return;
    setOpening(true);
    try {
      const { message } = await openUpdateDownload(release);
      notify(message);
    } catch (error) { notify(t('settings.about.downloadError', { message: messageFor(error) })); }
    finally { setOpening(false); }
  }
  async function copyCommand() {
    if (!notice?.copyCommand || !(await copyText(notice.copyCommand))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <SettingsCard id='about-heading'>
      <div className='flex flex-wrap items-center gap-2.5'>
        <span className='text-13 font-medium text-[color:var(--text-primary)] tabular-nums'>{t('settings.about.currentVersion', { version: APP_VERSION })}</span>
        {serverLabel && <span className={`${caption} tabular-nums`}>{serverLabel}</span>}
        <button type='button' className={quietButton} disabled={checking} onClick={() => void check()}>{checking ? t('settings.about.checking') : t('settings.about.check')}</button>
        {upToDate && <span className={caption}>{t('settings.about.upToDate', { version: APP_VERSION })}</span>}
        {offline && !notice && <span className={caption}>{t('settings.about.offline')}</span>}
      </div>
      {notice && <div className={subsection}>
        <p className={`${caption} text-[color:var(--text-primary)]`}>{notice.message}</p>
        <div className='flex flex-wrap gap-2'>
          {notice.copyCommand && <button type='button' className={quietButton} onClick={() => void copyCommand()}>{copied ? <Check className='w-3.5 h-3.5' /> : <Copy className='w-3.5 h-3.5' />}{copied ? t('settings.about.copied') : t('settings.about.copyCommand')}</button>}
          {notice.linkUrl && <button type='button' className={quietButton} onClick={async () => {
            if (notice.linkUrl && !(await openDownloadUrl(notice.linkUrl))) notify(t('settings.updater.linkFailed'));
          }}>{notice.linkLabel}</button>}
        </div>
      </div>}
      {release && <div className={subsection}>
        <div className={heading}>{t('settings.about.updateFound', { version: release.version.replace(/^v/i, '') })}</div>
        {release.notes && <p className={`${caption} whitespace-pre-line`}>{release.notes}</p>}
        <div className='flex flex-wrap gap-2'>
          <button type='button' className={primaryButton} disabled={opening} onClick={() => void openUpdate()}>{opening ? t('settings.updater.opening') : t('app.update.download')}</button>
          <button type='button' className={quietButton} onClick={() => { setRelease(null); onUpdateFound?.(null); }}>{t('settings.about.later')}</button>
        </div>
      </div>}
    </SettingsCard>
  );
}
