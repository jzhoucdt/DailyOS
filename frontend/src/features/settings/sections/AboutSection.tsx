import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { APP_VERSION, checkLatestRelease, compareSemver, detectUpdatePlatform, downloadAndInstallUpdate, type ReleaseInfo } from '../../../lib/appUpdater';
import { useVersionCheck } from '../../../lib/useVersionCheck';
import { describeServer, describeVersion } from '../../../lib/versionMessages';
import { copyText } from '../../../lib/versionStatus';
import { apiClient } from '../../../runtime';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, heading, primaryButton, quietButton, subsection } from '../styles';

export function AboutSection({ notify, onUpdateFound }: { notify: SettingsResult; onUpdateFound?: (version: string | null) => void }) {
  const [checking, setChecking] = useState(false);
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [upToDate, setUpToDate] = useState(false);
  const [offline, setOffline] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [copied, setCopied] = useState(false);
  const versions = useVersionCheck(true);
  const notice = describeVersion(versions.result);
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
        notify(`发现新版本 v${latest.version.replace(/^v/i, '')}`);
      } else {
        setRelease(null);
        if (next.state !== 'server-upgrade') onUpdateFound?.(null);
        setUpToDate(next.state === 'up-to-date' && !next.offline);
      }
    } catch (error) { notify(`检查更新失败：${messageFor(error)}`); }
    finally { setChecking(false); }
  }
  async function install() {
    if (!release) return;
    setInstalling(true);
    try {
      const result = await downloadAndInstallUpdate(release);
      notify(result.message ?? (result.ok ? '已开始下载更新' : '下载失败，请稍后重试'));
    } catch (error) { notify(`下载失败：${messageFor(error)}`); }
    finally { setInstalling(false); }
  }
  async function copyCommand() {
    if (!notice?.copyCommand || !(await copyText(notice.copyCommand))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return (
    <SettingsCard id='about-heading'>
      <div className='flex flex-wrap items-center gap-2.5'>
        <span className='text-13 font-medium text-[color:var(--text-primary)] tabular-nums'>当前客户端 v{APP_VERSION}</span>
        {serverLabel && <span className={`${caption} tabular-nums`}>{serverLabel}</span>}
        <button type='button' className={quietButton} disabled={checking} onClick={() => void check()}>{checking ? '正在检查…' : '检查更新'}</button>
        {upToDate && <span className={caption}>已是最新版本 v{APP_VERSION}</span>}
        {offline && !notice && <span className={caption}>暂时无法获取最新版本信息，请稍后重试</span>}
      </div>
      {notice && <div className={subsection}>
        <p className={`${caption} text-[color:var(--text-primary)]`}>{notice.message}</p>
        <div className='flex flex-wrap gap-2'>
          {notice.copyCommand && <button type='button' className={quietButton} onClick={() => void copyCommand()}>{copied ? <Check className='w-3.5 h-3.5' /> : <Copy className='w-3.5 h-3.5' />}{copied ? '已复制' : '复制升级命令'}</button>}
          {notice.linkUrl && <a className={quietButton} href={notice.linkUrl} target='_blank' rel='noopener noreferrer'>{notice.linkLabel}</a>}
        </div>
      </div>}
      {release && <div className={subsection}>
        <div className={heading}>发现新版本 v{release.version.replace(/^v/i, '')}</div>
        {release.notes && <p className={`${caption} whitespace-pre-line`}>{release.notes}</p>}
        <div className='flex flex-wrap gap-2'>
          <button type='button' className={primaryButton} disabled={installing} onClick={() => void install()}>{installing ? '正在下载安装程序...' : '立即下载并安装'}</button>
          <button type='button' className={quietButton} onClick={() => { setRelease(null); onUpdateFound?.(null); }}>稍后</button>
        </div>
      </div>}
    </SettingsCard>
  );
}
