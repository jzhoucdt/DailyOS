import { KeyRound, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { InlineConfirm } from '../components/InlineConfirm';
import { SettingsCard } from '../components/SettingsCard';
import { useInlineConfirm } from '../components/useInlineConfirm';
import { caption, heading, iconButton, input, primaryButton, quietButton, securityRow, subtleIcon, useIconScale } from '../styles';
import { authPath, type CreatedPat, type Pat, type SecurityData } from '../security/useSecurityData';
import { apiClient } from '../../../runtime';

const scopeTag = 'rounded-md bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-1.5 py-0.5 text-11 font-medium text-[color:var(--accent)]';

function Skeleton() {
  return (
    <div className='grid gap-2' aria-busy='true' aria-label='正在读取令牌'>
      {[0, 1].map((key) => <div key={key} className='h-12 animate-pulse rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)]' />)}
    </div>
  );
}

/** The plaintext token lives only in this component's state: leaving the page unmounts it and clears the value. */
export function TokensSection({ data, notify }: { data: SecurityData; notify: SettingsResult }) {
  const { tokens, tokensStatus, setTokens, retryTokens } = data;
  const iconScale = useIconScale();
  const confirm = useInlineConfirm();
  const [busyId, setBusyId] = useState('');
  const [patName, setPatName] = useState('DailyOS MCP');
  const [newToken, setNewToken] = useState<CreatedPat>();
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'failed'>('idle');
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const active = tokens.filter((pat) => !pat.revoked_at);

  useEffect(() => {
    if (copyState !== 'ok') return undefined;
    const timer = window.setTimeout(() => setCopyState('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function createToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyId('pat');
    try {
      const pat = await apiClient.request<CreatedPat>(`${authPath}/pats`, { method: 'POST', json: { name: patName.trim(), scopes: ['read', 'write'] } });
      setTokens((current) => [pat, ...current]);
      setNewToken(pat);
      setCopyState('idle');
      notify('访问令牌已生成，请立即复制保存。');
    } catch (error) {
      notify(`生成访问令牌失败：${messageFor(error)}`);
    } finally {
      setBusyId('');
    }
  }

  async function revoke(pat: Pat) {
    setBusyId(pat.id);
    setRowError(null);
    try {
      await apiClient.request(`${authPath}/pats/${encodeURIComponent(pat.id)}`, { method: 'DELETE' });
      setTokens((current) => current.filter((item) => item.id !== pat.id));
      confirm.cancel();
      notify('访问令牌已吊销。');
    } catch (error) {
      const message = `吊销令牌失败：${messageFor(error)}`;
      setRowError({ id: pat.id, message });
      notify(message);
    } finally {
      setBusyId('');
    }
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopyState('ok');
      notify('令牌已复制。');
    } catch {
      setCopyState('failed');
      notify('无法访问剪贴板，请手动选择并复制。');
    }
  }

  return (
    <>
      <SettingsCard id='pat-create-heading' title='生成令牌' icon={KeyRound}>
        <form className='grid gap-2' onSubmit={(event) => void createToken(event)}>
          <div className='flex items-center gap-1.5'>
            <input className={`${input} flex-1`} value={patName} maxLength={120} required aria-label='令牌名称' onChange={(event) => setPatName(event.target.value)} />
            <button className={primaryButton} type='submit' disabled={busyId === 'pat' || !patName.trim()}>
              {busyId === 'pat' ? <LoaderCircle className='animate-spin' size={15 * iconScale} /> : <Plus size={15 * iconScale} />}生成令牌
            </button>
          </div>
          <p className={caption}>权限：读取、写入</p>
        </form>
        {newToken && (
          <div className='grid gap-2 rounded-xl border border-[#C5A66A]/35 bg-[#C5A66A]/10 p-3' role='region' aria-label='新生成的令牌'>
            <strong className={heading}>请立即复制完整令牌</strong>
            <p className={caption}>令牌只显示这一次，关闭或离开此页后将无法再次查看</p>
            <code className='wrap-anywhere select-all font-mono text-xs text-[color:var(--text-primary)]'>{newToken.token}</code>
            <div className='flex flex-wrap gap-2'>
              <button type='button' className={quietButton} onClick={() => void copyToken(newToken.token)}>{copyState === 'ok' ? '已复制' : '复制令牌'}</button>
              <button type='button' className={quietButton} onClick={() => { setNewToken(undefined); setCopyState('idle'); }}>我已保存</button>
            </div>
            {copyState === 'failed' && <p className='text-xs text-[color:var(--priority-high)]' role='alert'>复制失败，请手动选中复制</p>}
          </div>
        )}
      </SettingsCard>
      <SettingsCard id='pat-list-heading' title='已有令牌'>
        {tokensStatus === 'error' && (
          <div className='flex flex-wrap items-center gap-2'>
            <p className={caption} role='alert'>部分登录安全信息暂时无法读取。</p>
            <button type='button' className={quietButton} onClick={retryTokens}>重试</button>
          </div>
        )}
        {tokensStatus === 'loading' && <Skeleton />}
        {tokensStatus === 'ready' && (active.length ? (
          <ul>
            {active.map((pat) => {
              const confirming = confirm.pendingId === pat.id;
              const busy = busyId === pat.id;
              return (
                <li key={pat.id} className={`${securityRow} flex-wrap`}>
                  <span className={subtleIcon}><KeyRound size={15 * iconScale} aria-hidden /></span>
                  <span className='grid min-w-0 flex-1 gap-0.5'>
                    <strong className='truncate text-13 font-medium text-[color:var(--text-primary)]'>{pat.name} <code className={`font-mono ${caption}`}>dos_pat_{pat.key_prefix}_…</code></strong>
                    <span className={`flex flex-wrap items-center gap-1.5 ${caption}`}>
                      {pat.scopes.map((scope) => <span key={scope} className={scopeTag}>{scope}</span>)}
                      <small>创建于 {dateLabel(pat.created_at)}</small>
                    </span>
                  </span>
                  {!confirming && (
                    <button type='button' className={`${iconButton} hover:text-[#A44F48] dark:hover:text-[#E4958D]`} aria-label={`吊销令牌 ${pat.name}`} title='吊销令牌' disabled={busy}
                      onClick={() => { setRowError(null); confirm.ask(pat.id); }}>
                      <Trash2 size={15 * iconScale} />
                    </button>
                  )}
                  {confirming && (
                    <InlineConfirm message='撤销后使用此令牌的客户端将立即失效，无法恢复' confirmLabel='确认撤销' busyLabel='撤销中…' busy={busy}
                      onConfirm={() => void revoke(pat)} onCancel={confirm.cancel} />
                  )}
                  {rowError?.id === pat.id && <p className='w-full text-xs text-[color:var(--priority-high)]' role='alert'>{rowError.message}</p>}
                </li>
              );
            })}
          </ul>
        ) : <p className={caption}>尚未创建访问令牌</p>)}
      </SettingsCard>
    </>
  );
}
