import { useI18n } from '../../../i18n';
import { isDemoMode } from '../../../demo/demoMode';
import { Check, LoaderCircle, LogOut, Upload } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { dangerButton, field, input, primaryButton, quietButton, subsection, useIconScale } from '../styles';
import { saveProfile, useEntities, useUserId } from '../../../runtime';
import { completeLogout, flushPendingOutbox, getPendingOutboxCount } from '../../../sessionLifecycle';

export function ProfileSection({ notify, avatarUrl, avatarCustom, onChangeAvatar }: {
  notify: SettingsResult;
  avatarUrl: string;
  avatarCustom: boolean;
  onChangeAvatar: (file: File) => Promise<void>;
}) {
  const { t } = useI18n();
  const iconScale = useIconScale();
  const userId = useUserId();
  const profile = useEntities('userProfile').find((entry) => entry.id === userId);
  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [logoutStep, setLogoutStep] = useState<'pending' | 'cache' | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    setNickname(profile?.nickname ?? '');
    setBio(profile?.bio ?? '');
  }, [profile?.nickname, profile?.bio]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await saveProfile({ nickname: nickname.trim() || null, bio: bio.trim() || null });
      notify(t('settings.profile.saved'));
    } catch (error) {
      notify(t('settings.profile.saveError', { message: messageFor(error) }));
    } finally {
      setSaving(false);
    }
  }

  async function changeAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setSaving(true);
    try {
      await onChangeAvatar(file);
      notify(t('settings.profile.avatarUpdated'));
    } catch (error) {
      notify(t('settings.profile.avatarError', { message: messageFor(error) }));
    } finally {
      setSaving(false);
    }
  }

  async function logout(clearCache: boolean) {
    setLoggingOut(true);
    setLogoutError('');
    try {
      await completeLogout({ clearCache });
    } catch (error) {
      setLogoutError(t('settings.profile.logoutError', { message: messageFor(error) }));
    } finally {
      setLoggingOut(false);
    }
  }

  async function beginLogout() {
    setLoggingOut(true);
    try {
      const count = await getPendingOutboxCount(userId);
      setPendingCount(count);
      setLogoutStep(count > 0 ? 'pending' : 'cache');
    } catch {
      setPendingCount(0);
      setLogoutStep('cache');
    } finally {
      setLoggingOut(false);
    }
  }

  async function advanceAfterSync() {
    setLoggingOut(true);
    setLogoutError('');
    try {
      await flushPendingOutbox();
      setLogoutStep('cache');
    } catch (error) {
      setLogoutError(t('settings.profile.logoutError', { message: messageFor(error) }));
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <SettingsCard id='profile-heading'>
      <form className='grid gap-3' onSubmit={(event) => void save(event)}>
        <div className='flex flex-wrap items-center gap-2.5'>
          <span className='grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]' role='img' aria-label={nickname || t('settings.profile.avatar')}>
            <img className={`size-full object-cover ${avatarCustom ? '' : 'scale-[1.22] object-[42%_30%]'}`} src={avatarUrl} alt='' />
          </span>
          <label className={`${quietButton} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--accent)] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40`}>
            <Upload size={15 * iconScale} aria-hidden />{t('settings.profile.uploadAvatar')}
            <input className='sr-only' type='file' accept='image/*' disabled={saving} onChange={(event) => void changeAvatar(event)} />
          </label>
        </div>
        <label className={field}><span>{t('settings.profile.nickname')}</span><input className={input} value={nickname} maxLength={80} autoComplete='nickname'
          onChange={(event) => setNickname(event.target.value)} placeholder={t('settings.profile.nicknameFallback')} /></label>
        <label className={field}><span>{t('settings.profile.bio')}</span><textarea className={`${input} resize-y`} value={bio} rows={3} maxLength={300}
          onChange={(event) => setBio(event.target.value)} placeholder={t('settings.profile.bioPlaceholder')} /></label>
        <button className={primaryButton} type='submit' disabled={saving}>{saving ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Check size={15 * iconScale} />}{t('settings.profile.save')}</button>
      </form>
      {!isDemoMode() && <div className={subsection}>
        {confirmLogout ? (
          <div role='dialog' aria-modal='true' aria-label={t('settings.profile.logout')} className='grid gap-3'>
            {logoutStep === 'pending' ? <>
              <p>{t('settings.profile.logoutPending', { count: pendingCount })}</p>
              <button type='button' className={primaryButton} disabled={loggingOut} onClick={() => void advanceAfterSync()}>{t('settings.profile.logoutWaitSync')}</button>
              <button type='button' className={dangerButton} disabled={loggingOut} onClick={() => setLogoutStep('cache')}>{t('settings.profile.logoutDirect')}</button>
            </> : <>
              <p>{t('settings.profile.logoutCache')}</p>
              <button type='button' className={dangerButton} disabled={loggingOut} onClick={() => void logout(true)}>{t('settings.profile.logoutClearCache')}</button>
              <button type='button' className={quietButton} disabled={loggingOut} onClick={() => void logout(false)}>{t('settings.profile.logoutKeepCache')}</button>
            </>}
            <button type='button' className={quietButton} onClick={() => { setConfirmLogout(false); setLogoutStep(null); setLogoutError(''); }}>{t('app.cancel')}</button>
          </div>
        ) : (
          <button type='button' className={`${dangerButton} min-h-11 w-full`} disabled={saving || loggingOut} onClick={() => { setConfirmLogout(true); void beginLogout(); }}>
            <LogOut size={16 * iconScale} aria-hidden />{t('settings.profile.logout')}
          </button>
        )}
        {logoutError && <p className='text-xs text-[color:var(--priority-high)]' role='alert'>{logoutError}</p>}
      </div>}
    </SettingsCard>
  );
}
