import { Globe } from 'lucide-react';
import { isDemoMode } from '../../demo/demoMode';
import { useI18n, type MessageKey } from '../../i18n';
import { ApiError } from '../../lib/apiClient';
import { getAuthDevice, getClientId } from '../../lib/authDevice';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiClient } from '../../runtime';
import { useAliyunCaptcha, type AliyunConfig } from './useAliyunCaptcha';
import { Turnstile } from './Turnstile';
import { AnnouncementBanner } from '../../components/AnnouncementBanner';
import type { Announcement } from '../../lib/announcements';
import { AuthCredentialsError, storeAuthSession, type LoginResult } from './authSession';
import { OidcSignIn } from './OidcSignIn';
import { OidcCallbackFeedback } from './OidcCallbackFeedback';

const authPath = '/api/v1/auth';
const field = 'grid min-w-0 gap-1.5 text-xs font-medium text-[color:var(--text-secondary)]';
const input = 'h-10 w-full min-w-0 px-3.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-13 font-normal text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors';

function normalizePhone(value: string): string | null {
  const number = value.trim().replace(/[\s()-]/g, '');
  if (/^1\d{10}$/.test(number)) return `+86${number}`;
  return /^\+[1-9]\d{6,14}$/.test(number) ? number : null;
}


/** `?invite=CODE` from a shared invite link; empty when absent. */
function readInviteParam(): string {
  try { return new URLSearchParams(window.location.search).get('invite')?.trim() ?? ''; } catch { return ''; }
}

interface AuthConfig extends AliyunConfig {
  auth_mode: 'password' | 'sms';
  allow_signup: boolean;
  signup_mode?: 'closed' | 'invite' | 'open';
  needs_setup?: boolean;
  announcements?: Announcement[];
  provider: 'none' | 'aliyun' | 'turnstile';
  site_key: string;
}

const authDetails: Record<string, MessageKey> = {
  'Phone must be in E.164 format': 'auth.invalidPhone',
  'CAPTCHA verification is required': 'auth.captchaRequired',
  'CAPTCHA provider unavailable': 'auth.captchaUnavailable',
  'CAPTCHA verification failed': 'auth.captchaFailed',
  'SMS login is disabled': 'auth.smsDisabled',
  'Unsupported SMS template': 'auth.unsupportedTemplate',
  'Please wait before requesting another code': 'auth.rateLimit',
  'Daily SMS limit reached': 'auth.dailySmsLimit',
  'SMS delivery failed': 'auth.smsFailed',
  'Invalid verification code': 'auth.invalidCode',
  'Invalid or expired verification code': 'auth.invalidCode',
  'Password login is disabled': 'auth.passwordUnavailable',
  'Invalid username, email or password': 'auth.invalidPassword',
  'Account signup is disabled': 'auth.signupDisabled',
  'Account is disabled': 'auth.accountDisabled',
  'An invite code is required': 'auth.inviteRequired',
  'Invalid invite code': 'auth.inviteInvalid',
  'Invite code has been revoked': 'auth.inviteRevoked',
  'Invite code has expired': 'auth.inviteExpired',
  'Invite code is exhausted': 'auth.inviteExhausted',
  'That username or email is already in use': 'auth.accountExists',
  'Provide a username or email': 'auth.accountIdentifierRequired',
  'Username must be 1–64 letters, numbers, dots, underscores or hyphens': 'auth.usernameRules',
  'Invalid email address': 'auth.invalidEmail',
  'Password must be 8–1024 characters': 'auth.passwordLength',
};

class AuthInputError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}

function authErrorKey(error: unknown): MessageKey {
  if (error instanceof AuthInputError) return error.key;
  if (error instanceof AuthCredentialsError) return 'auth.credentialsMissing';
  if (error instanceof ApiError) {
    const { body } = error;
    const detail = typeof body === 'string' ? body : body && typeof body === 'object' && 'detail' in body ? body.detail : undefined;
    if (typeof detail === 'string' && Object.hasOwn(authDetails, detail)) {
      const key = authDetails[detail];
      if (key) return key;
    }
    if (error.status === 429) return 'error.rateLimit';
    if (error.status >= 500) return 'error.serviceDown';
  }
  if (error instanceof DOMException && error.name === 'TimeoutError') return 'error.timeout';
  return 'auth.requestFailed';
}

const button = 'h-10 rounded-xl px-3 bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40';

export function AuthView({ oidcError, oidcPending = false }: { oidcError?: MessageKey; oidcPending?: boolean }) {
  const { isZh, setLanguage, t } = useI18n();
  const [server, setServer] = useState(() => apiClient.getConfiguredBaseUrl() || (apiClient.isNative() ? '' : window.location.origin));
  const [config, setConfig] = useState<AuthConfig>();
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [signup, setSignup] = useState(false);
  const [inviteCode, setInviteCode] = useState(readInviteParam);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [feedback, setFeedback] = useState<{ error: boolean; message: MessageKey }>();
  const configRequest = useRef<AbortController | undefined>(undefined);
  const sms = config?.auth_mode === 'sms';
  const setup = config?.needs_setup === true && !isDemoMode();
  const signupMode = config?.signup_mode ?? (config?.allow_signup ? 'open' : 'closed');
  const signupAllowed = signupMode !== 'closed';
  const inviteRequired = signupMode === 'invite';
  const captchaAction = !setup && (sms || signup);
  const aliyun = useAliyunCaptcha(captchaAction && config?.provider === 'aliyun' ? config : undefined, async (token) => {
    const ok = await authenticate(sms ? 'send' : 'signup', token);
    return { captchaResult: ok, bizResult: ok };
  });

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function connect(value: string): Promise<AuthConfig> {
    if (!value.trim() && apiClient.isNative()) throw new AuthInputError('auth.serverRequired');
    configRequest.current?.abort();
    const request = new AbortController();
    configRequest.current = request;
    try { apiClient.setBaseUrl(value); } catch { throw new AuthInputError('auth.invalidServer'); }
    const next = await apiClient.request<AuthConfig>(authPath + '/config', {
      auth: false, cache: 'no-store', signal: request.signal,
    });
    if (!['password', 'sms'].includes(next?.auth_mode)) throw new AuthInputError('auth.serverUnavailable');
    request.signal.throwIfAborted();
    setConfig(next);
    if (next.signup_mode === 'invite' && readInviteParam()) setSignup(true);
    return next;
  }

  useEffect(() => {
    if (server) void connect(server).catch(() => undefined);
    return () => configRequest.current?.abort();
    // Check the saved address at mount. Address edits are checked on blur or submit.
  }, []);

  async function authenticate(action: 'send' | 'login' | 'signup', token?: string) {
    setBusy(true);
    setFeedback(undefined);
    try {
      const settings = config ?? await connect(server);
      const smsMode = settings.auth_mode === 'sms';
      if (smsMode && action === 'login' && !sms) return false;
      const number = smsMode ? normalizePhone(phone) : null;
      if (smsMode && !number) throw new AuthInputError('auth.invalidPhone');
      if (action === 'signup' && settings.signup_mode === 'invite' && !inviteCode.trim()) throw new AuthInputError('auth.inviteRequired');
      if ((action === 'send' || action === 'signup') && settings.provider !== 'none' && !token) {
        throw new AuthInputError('auth.captchaRequired');
      }
      const endpoint = action === 'send' ? '/sms/send' : action === 'signup' ? '/signup' : smsMode ? '/verify-code' : '/login';
      const credentials = action === 'send' ? { phone: number, captcha_verify_param: token }
        : action === 'signup' ? { username: username.trim() || undefined, email: email.trim() || undefined, password, captcha_verify_param: token, invite_code: settings.signup_mode === 'invite' ? inviteCode.trim() : undefined }
        : smsMode ? { phone: number, code } : { identifier, password };
      const result = await apiClient.request<LoginResult>(authPath + endpoint, {
        method: 'POST', auth: false, cache: 'no-store',
        json: action === 'send' ? credentials : { ...credentials, ...getAuthDevice(), client_id: getClientId() },
      });
      if (action === 'send') {
        setSeconds(60);
        setFeedback({ error: false, message: 'auth.smsSent' });
      } else if (action === 'signup') {
        setIdentifier(username.trim() || email.trim());
        setSignup(false);
        setPassword('');
        setFeedback({ error: false, message: 'auth.accountCreated' });
      } else {
        if (!result?.user?.id) throw new AuthCredentialsError();
        storeAuthSession(result);
      }
      return true;
    } catch (error) {
      setFeedback({ error: true, message: authErrorKey(error) });
      return false;
    } finally {
      if (action !== 'login') {
        setCaptchaToken('');
        setCaptchaReset((value) => value + 1);
      }
      setBusy(false);
    }
  }

  async function setupAdmin() {
    setBusy(true);
    setFeedback(undefined);
    try {
      if (!config) await connect(server);
      if (!username.trim() && !email.trim()) throw new AuthInputError('auth.accountIdentifierRequired');
      if (password.length < 8 || password.length > 1024) throw new AuthInputError('auth.passwordLength');
      if (password !== confirmPassword) throw new AuthInputError('auth.passwordMismatch');
      const result = await apiClient.request<LoginResult>(authPath + '/setup', {
        method: 'POST', auth: false, cache: 'no-store',
        json: { username: username.trim() || undefined, email: email.trim() || undefined, password, ...getAuthDevice(), client_id: getClientId() },
      });
      if (!result?.user?.id) throw new AuthCredentialsError();
      storeAuthSession(result);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        // Another admin finished setup first: fall back to the normal sign-in form.
        setPassword('');
        setConfirmPassword('');
        setIdentifier(username.trim() || email.trim());
        try { await connect(server); } catch { setConfig((current) => current && { ...current, needs_setup: false }); }
        setFeedback({ error: false, message: 'auth.setupAlreadyDone' });
      } else setFeedback({ error: true, message: authErrorKey(error) });
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (oidcPending) return;
    if (setup) {
      await setupAdmin();
      return;
    }
    if (signup && aliyun.enabled) {
      const error = await aliyun.open();
      if (error) setFeedback({ error: true, message: error });
      return;
    }
    await authenticate(signup ? 'signup' : 'login', captchaToken);
  }

  async function sendCode() {
    if (!normalizePhone(phone)) {
      setFeedback({ error: true, message: 'auth.invalidPhone' });
      return;
    }
    if (aliyun.enabled) {
      const error = await aliyun.open();
      if (error) setFeedback({ error: true, message: error });
    } else {
      await authenticate('send', captchaToken);
    }
  }

  return (
    <main className="relative grid min-h-dvh place-items-center bg-[color:var(--surface-inset)] p-4" aria-labelledby="auth-title">
      {config?.announcements?.length ? <div className="absolute left-4 right-36 top-[max(1rem,env(safe-area-inset-top))] z-10"><AnnouncementBanner announcements={config.announcements} /></div> : null}
      <button type="button" aria-label={t('auth.switchLanguage')} title={t('auth.switchLanguage')}
        className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] inline-flex items-center gap-1.5 rounded-full border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
        onClick={() => { setLanguage(isZh ? 'en-US' : 'zh-CN'); setCaptchaToken(''); }}>
        <Globe className="size-3.5" aria-hidden />{t('auth.targetLanguage')}
      </button>
      <section className="w-full max-w-sm rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-5 sm:p-7">
        <header className="flex items-center gap-3 mb-6">
          <img src={`${import.meta.env.BASE_URL}icons/dailyos-logo.svg`} alt="" className="size-11 rounded-2xl shadow-sm" />
          <h1 id="auth-title" className="text-22 font-semibold text-[color:var(--text-primary)]">DailyOS</h1>
        </header>
        {setup && <div className="-mt-2 mb-5 grid gap-1.5">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">{t('auth.setupTitle')}</h2>
          <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">{t('auth.setupSubtitle')}</p>
        </div>}
        <form className="grid gap-3.5" onSubmit={(event) => void submit(event)}>
          <OidcCallbackFeedback error={oidcError} pending={oidcPending} />
          <label className={field}>
            <span>{t('auth.serverAddress')}</span>
            <input className={input} inputMode="url" autoComplete="url" spellCheck={false} autoCapitalize="none"
              placeholder="https://dailyos.example.com" value={server} disabled={busy || aliyun.opening} onChange={(event) => {
                configRequest.current?.abort();
                setServer(event.target.value);
                setConfig(undefined);
                setCaptchaToken('');
                setSignup(false);
                setSeconds(0);
                setCode('');
                setPassword('');
                setFeedback(undefined);
              }} onBlur={() => {
                if (!config && server.trim()) void connect(server).catch((error: unknown) => {
                  if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback({ error: true, message: authErrorKey(error) });
                });
              }} />
          </label>
          {setup ? <>
            <label className={field}><span>{t('auth.username')}</span>
              <input className={input} name="username" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label className={field}><span>{t('auth.email')}</span>
              <input className={input} name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label className={field}><span>{t('auth.password')}</span>
              <input className={input} name="password" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <label className={field}><span>{t('auth.confirmPassword')}</span>
              <input className={input} name="confirm_password" type="password" required minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            </label>
          </> : sms ? <>
            <label className={field}><span>{t('auth.phone')}</span>
              <input className={input} type="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} />
            </label>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
              <label className={field}><span>{t('auth.code')}</span>
                <input className={input} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required
                  value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
              </label>
              <button type="button" className={button} disabled={busy || seconds > 0 || aliyun.opening} onClick={() => void sendCode()}>
                {seconds > 0 ? t('auth.resendCountdown', { count: seconds }) : t('auth.getCode')}
              </button>
            </div>
          </> : <>
            {signup ? <>
              <label className={field}><span>{t('auth.username')}</span>
                <input className={input} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
              </label>
              <label className={field}><span>{t('auth.email')}</span>
                <input className={input} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              {inviteRequired && <label className={field}><span>{t('auth.inviteCode')}</span>
                <input className={input} name="invite_code" autoComplete="off" spellCheck={false} autoCapitalize="characters" required placeholder="DAILY-XXXX-XXXX"
                  value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} />
              </label>}
            </> :<label className={field}><span>{t('auth.usernameOrEmail')}</span>
              <input className={input} autoComplete="username" required value={identifier} onChange={(event) => setIdentifier(event.target.value)} />
            </label>}
            <label className={field}><span>{t('auth.password')}</span>
              <input className={input} type="password" required minLength={signup ? 8 : undefined}
                autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
          </>}
          {captchaAction && config?.provider === 'aliyun' && <>
            <div id="aliyun-captcha-element" />
            <button id="aliyun-captcha-trigger" type="button" tabIndex={-1} aria-hidden="true" className="hidden" />
          </>}
          {captchaAction && config?.provider === 'turnstile' && <Turnstile key={captchaReset} siteKey={config.site_key} onToken={setCaptchaToken} />}
          {feedback && <p className={'text-xs ' + (feedback.error ? 'text-[color:var(--priority-high)]' : 'text-[color:var(--text-secondary)]')}
            role={feedback.error ? 'alert' : 'status'}>{t(feedback.message)}</p>}
          <button className={button} type="submit" disabled={busy || aliyun.opening || oidcPending}>
            {busy ? t('auth.working') : setup ? t('auth.setupSubmit') : signup ? t('auth.signUp') : t('auth.signIn')}
          </button>
          {!setup && !sms && signupAllowed && <button type="button" className="text-xs text-[color:var(--text-secondary)]"
            disabled={busy || aliyun.opening} onClick={() => { setSignup(!signup); setCaptchaToken(''); setFeedback(undefined); }}>
            {signup ? t('auth.backToSignIn') : t('auth.createAccount')}
          </button>}
          {config && !setup && <OidcSignIn server={server} inviteCode={inviteCode} disabled={busy || aliyun.opening || oidcPending} />}
        </form>
      </section>
    </main>
  );
}
