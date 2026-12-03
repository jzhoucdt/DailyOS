import { useI18n } from '../../i18n';
import { useEffect, useRef, useState } from 'react';

interface TurnstileApi {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let loading: Promise<void> | undefined;

function loadSdk(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new Error('Turnstile could not load'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const { locale, t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let id: string | undefined;
    void loadSdk().then(() => {
      if (!active || !host.current || !window.turnstile) return;
      id = window.turnstile.render(host.current, {
        sitekey: siteKey,
        callback: (token: string) => { if (active) onToken(token); },
        'expired-callback': () => { if (active) onToken(''); },
        'error-callback': () => { if (active) onToken(''); },
        size: 'flexible',
        language: locale === 'zh-CN' ? 'zh-cn' : 'en',
      });
    }).catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      if (id !== undefined) window.turnstile?.remove(id);
    };
  }, [siteKey, onToken, locale]);

  return <div ref={host}>{failed && <p role="alert">{t('auth.captchaLoadFailed')}</p>}</div>;
}
