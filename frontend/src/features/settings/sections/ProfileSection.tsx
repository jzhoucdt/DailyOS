import { Check, LoaderCircle, LogOut, Upload } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { dangerButton, field, input, primaryButton, quietButton, subsection, useIconScale } from '../styles';
import { apiClient, saveProfile, useEntities, useUserId } from '../../../runtime';

export function ProfileSection({ notify, avatarUrl, avatarCustom, onChangeAvatar }: {
  notify: SettingsResult;
  avatarUrl: string;
  avatarCustom: boolean;
  onChangeAvatar: (file: File) => Promise<void>;
}) {
  const iconScale = useIconScale();
  const userId = useUserId();
  const profile = useEntities('userProfile').find((entry) => entry.id === userId);
  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [saving, setSaving] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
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
      notify('个人资料已保存。');
    } catch (error) {
      notify(`保存资料失败：${messageFor(error)}`);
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
      notify('头像已更新。');
    } catch (error) {
      notify('上传头像失败：' + messageFor(error));
    } finally {
      setSaving(false);
    }
  }

  async function logout() {
    setLoggingOut(true);
    setLogoutError('');
    try {
      await apiClient.revokeSession();
    } catch (error) {
      setLogoutError(`退出登录失败：${messageFor(error)}`);
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <SettingsCard id='profile-heading'>
      <form className='grid gap-3' onSubmit={(event) => void save(event)}>
        <div className='flex flex-wrap items-center gap-2.5'>
          <span className='grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]' role='img' aria-label={nickname || '用户头像'}>
            <img className={`size-full object-cover ${avatarCustom ? '' : 'scale-[1.22] object-[42%_30%]'}`} src={avatarUrl} alt='' />
          </span>
          <label className={`${quietButton} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--accent)] has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40`}>
            <Upload size={15 * iconScale} aria-hidden />上传头像
            <input className='sr-only' type='file' accept='image/*' disabled={saving} onChange={(event) => void changeAvatar(event)} />
          </label>
        </div>
        <label className={field}><span>昵称</span><input className={input} value={nickname} maxLength={80} autoComplete='nickname'
          onChange={(event) => setNickname(event.target.value)} placeholder='留空时显示手机号' /></label>
        <label className={field}><span>个人简介</span><textarea className={`${input} resize-y`} value={bio} rows={3} maxLength={300}
          onChange={(event) => setBio(event.target.value)} placeholder='写一句介绍自己' /></label>
        <button className={primaryButton} type='submit' disabled={saving}>{saving ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Check size={15 * iconScale} />}保存资料</button>
      </form>
      <div className={subsection}>
        {confirmLogout ? (
          <InlineConfirm message='确认退出当前设备的登录？' confirmLabel='确认退出' busyLabel='退出中…' busy={loggingOut}
            onConfirm={() => void logout()} onCancel={() => { setConfirmLogout(false); setLogoutError(''); }} />
        ) : (
          <button type='button' className={`${dangerButton} min-h-11 w-full`} disabled={saving} onClick={() => setConfirmLogout(true)}>
            <LogOut size={16 * iconScale} aria-hidden />退出登录
          </button>
        )}
        {logoutError && <p className='text-xs text-[color:var(--priority-high)]' role='alert'>{logoutError}</p>}
      </div>
    </SettingsCard>
  );
}
