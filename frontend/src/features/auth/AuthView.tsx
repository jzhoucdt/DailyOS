import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiClient, describeError } from '../../runtime';
import { useAliyunCaptcha, type AliyunConfig } from './useAliyunCaptcha';
import { Turnstile } from './Turnstile';

const authPath = '/api/v1/auth';
const field = 'grid min-w-0 gap-1.5 text-xs font-medium text-[color:var(--text-secondary)]';
const input = 'h-10 w-full min-w-0 px-3.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-13 font-normal text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:border-[color:var(--accent)] transition-colors';

interface LoginResult {
  access_token: string;
  refresh_token: string;
  user: { id: string };
}

function normalizePhone(value: string): string | null {
  const number = value.trim().replace(/[\s()-]/g, '');
  if (/^1\d{10}$/.test(number)) return `+86${number}`;
  return /^\+[1-9]\d{6,14}$/.test(number) ? number : null;
}

function deviceDetails() {
  const agent = navigator.userAgent;
  const names = [
    ['Android', /Android/],
    ['iPhone', /iPhone/],
    ['iPad', /iPad/],
    ['Windows', /Windows/],
    ['macOS', /Macintosh/],
    ['Linux', /Linux/],
  ] as const;
  const platform = names.find(([, pattern]) => pattern.test(agent))?.[0] ?? 'Web';
  return { device_name: `DailyOS · ${platform}`, platform: platform.toLowerCase() };
}


interface AuthConfig extends AliyunConfig {
  auth_mode: 'password' | 'sms';
  allow_signup: boolean;
  provider: 'none' | 'aliyun' | 'turnstile';
  site_key: string;
}

const button = 'h-10 rounded-xl px-3 bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40';

export function AuthView() {
  const [server, setServer] = useState(() => apiClient.getConfiguredBaseUrl() || (apiClient.isNative() ? '' : window.location.origin));
  const [config, setConfig] = useState<AuthConfig>();
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const configRequest = useRef<AbortController | undefined>(undefined);
  const sms = config?.auth_mode === 'sms';
  const captchaAction = sms || signup;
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
    if (!value.trim() && apiClient.isNative()) throw new Error('请输入服务器地址 / Enter your server URL');
    configRequest.current?.abort();
    const request = new AbortController();
    configRequest.current = request;
    apiClient.setBaseUrl(value);
    const next = await apiClient.request<AuthConfig>(authPath + '/config', {
      auth: false, cache: 'no-store', signal: request.signal,
    });
    if (!['password', 'sms'].includes(next?.auth_mode)) throw new Error('无法连接到 DailyOS / DailyOS server unavailable');
    request.signal.throwIfAborted();
    setConfig(next);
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
      if (smsMode && !number) throw new Error('请输入含区号的手机号 / Enter a phone number with country code');
      if ((action === 'send' || action === 'signup') && settings.provider !== 'none' && !token) {
        throw new Error('请完成人机验证 / Complete CAPTCHA');
      }
      const endpoint = action === 'send' ? '/sms/send' : action === 'signup' ? '/signup' : smsMode ? '/verify-code' : '/login';
      const credentials = action === 'send' ? { phone: number, captcha_verify_param: token }
        : action === 'signup' ? { username: username.trim() || undefined, email: email.trim() || undefined, password, captcha_verify_param: token }
        : smsMode ? { phone: number, code, ...deviceDetails() } : { identifier, password, ...deviceDetails() };
      const result = await apiClient.request<LoginResult>(authPath + endpoint, {
        method: 'POST', auth: false, cache: 'no-store', json: credentials,
      });
      if (action === 'send') {
        setSeconds(60);
        setFeedback({ error: false, message: '验证码已请求 / Verification code requested' });
      } else if (action === 'signup') {
        setIdentifier(username.trim() || email.trim());
        setSignup(false);
        setPassword('');
        setFeedback({ error: false, message: '账号已创建，请登录 / Account created. Sign in to continue.' });
      } else {
        if (!result?.access_token || !result.refresh_token || !result.user?.id) throw new Error('Invalid login response');
        apiClient.setTokens({ accessToken: result.access_token, refreshToken: result.refresh_token, userId: result.user.id });
      }
      return true;
    } catch (error) {
      setFeedback({ error: true, message: describeError(error) });
      return false;
    } finally {
      if (action !== 'login') {
        setCaptchaToken('');
        setCaptchaReset((value) => value + 1);
      }
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (signup && aliyun.enabled) {
      const error = await aliyun.open();
      if (error) setFeedback({ error: true, message: error });
      return;
    }
    await authenticate(signup ? 'signup' : 'login', captchaToken);
  }

  async function sendCode() {
    if (!normalizePhone(phone)) {
      setFeedback({ error: true, message: '请输入含区号的手机号 / Enter a phone number with country code' });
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
    <main className="grid min-h-dvh place-items-center bg-[color:var(--surface-inset)] p-4" aria-labelledby="auth-title">
      <section className="w-full max-w-sm rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-5 sm:p-7">
        <header className="flex items-center gap-3 mb-6">
          <img src={`${import.meta.env.BASE_URL}icons/dailyos-logo.svg`} alt="" className="size-11 rounded-2xl shadow-sm" />
          <h1 id="auth-title" className="text-22 font-semibold text-[color:var(--text-primary)]">DailyOS</h1>
        </header>
        <form className="grid gap-3.5" onSubmit={(event) => void submit(event)}>
          <label className={field}>
            <span>服务器地址 / Server URL</span>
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
                  if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback({ error: true, message: describeError(error) });
                });
              }} />
          </label>
          {sms ? <>
            <label className={field}><span>手机号 / Phone number</span>
              <input className={input} type="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} />
            </label>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
              <label className={field}><span>验证码 / Code</span>
                <input className={input} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required
                  value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
              </label>
              <button type="button" className={button} disabled={busy || seconds > 0 || aliyun.opening} onClick={() => void sendCode()}>
                {seconds > 0 ? seconds + 's' : '获取验证码 / Send code'}
              </button>
            </div>
          </> : <>
            {signup ? <>
              <label className={field}><span>用户名 / Username</span>
                <input className={input} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
              </label>
              <label className={field}><span>邮箱 / Email</span>
                <input className={input} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
            </> : <label className={field}><span>用户名或邮箱 / Username or email</span>
              <input className={input} autoComplete="username" required value={identifier} onChange={(event) => setIdentifier(event.target.value)} />
            </label>}
            <label className={field}><span>密码 / Password</span>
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
            role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
          <button className={button} type="submit" disabled={busy || aliyun.opening}>
            {busy ? '处理中 / Working…' : signup ? '注册 / Sign up' : '登录 / Sign in'}
          </button>
          {!sms && config?.allow_signup && <button type="button" className="text-xs text-[color:var(--text-secondary)]"
            disabled={busy || aliyun.opening} onClick={() => { setSignup(!signup); setCaptchaToken(''); setFeedback(undefined); }}>
            {signup ? '返回登录 / Back to sign in' : '创建账号 / Create account'}
          </button>}
        </form>
      </section>
    </main>
  );
}
