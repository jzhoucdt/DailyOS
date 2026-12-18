import { useCallback, useEffect, useRef, useState } from 'react';
import { getLocale, useI18n } from '../../i18n';
import { apiClient } from '../../runtime';

export interface CaptchaConfig { enabled: boolean; prefix: string; scene_id: string; region: string }
export interface CaptchaOutcome { captchaResult: boolean; bizResult: boolean }

interface CaptchaInstance { destroy?: () => void }
type CaptchaErrorKey = 'auth.captchaSdkError' | 'auth.captchaNotReady' | 'auth.captchaLoadFailed';
class CaptchaScriptError extends Error {}

declare global {
  interface Window {
    AliyunCaptchaConfig?: { region: string; prefix: string };
    initAliyunCaptcha?: (options: Record<string, unknown>) => Promise<unknown> | void;
    destroyCaptcha?: () => void;
  }
}

const sdkUrl = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
let sdkLoading: Promise<void> | null = null;

function applyGlobalConfig(config: CaptchaConfig) {
  window.AliyunCaptchaConfig = { region: config.region || 'cn', prefix: config.prefix };
}

function loadSdk(config: CaptchaConfig): Promise<void> {
  if (typeof window.initAliyunCaptcha === 'function') return Promise.resolve();
  sdkLoading ??= new Promise<void>((resolve, reject) => {
    applyGlobalConfig(config);
    const script = document.createElement('script');
    script.src = sdkUrl;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      sdkLoading = null;
      script.remove();
      reject(new CaptchaScriptError());
    };
    document.head.appendChild(script);
  });
  return sdkLoading;
}

function parseConfig(value: unknown): CaptchaConfig | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  if (body.enabled !== true) return null;
  if (typeof body.scene_id !== 'string' || !body.scene_id || typeof body.prefix !== 'string' || !body.prefix) return null;
  return { enabled: true, prefix: body.prefix, scene_id: body.scene_id, region: typeof body.region === 'string' && body.region ? body.region : 'cn' };
}

function teardownInstance(instance?: CaptchaInstance) {
  try { instance?.destroy?.(); } catch { /* Already torn down. */ }
  try { window.destroyCaptcha?.(); } catch { /* Already torn down. */ }
  document.getElementById('aliyunCaptcha-mask')?.remove();
  document.getElementById('aliyunCaptcha-window-popup')?.remove();
}

/**
 * Loads the public captcha config once, preloads the SDK when active, and opens a fresh
 * Aliyun Captcha 2.0 popup on demand via `immediate: true` whenever `open()` is called.
 */
export function useAliyunCaptcha(active: boolean, verify: (param: string) => Promise<CaptchaOutcome>) {
  const { locale } = useI18n();
  const [config, setConfig] = useState<CaptchaConfig | null>(null);
  const [opening, setOpening] = useState(false);
  const verifyRef = useRef(verify);
  const instanceRef = useRef<CaptchaInstance | undefined>(undefined);
  const configRequestRef = useRef<Promise<CaptchaConfig | null> | null>(null);
  const configRef = useRef<CaptchaConfig | null>(null);

  useEffect(() => { verifyRef.current = verify; });

  const ensureConfig = useCallback(({ force = false }: { force?: boolean } = {}): Promise<CaptchaConfig | null> => {
    if (!force && configRef.current) return Promise.resolve(configRef.current);
    if (!force && configRequestRef.current) return configRequestRef.current;
    const request = apiClient.request<unknown>('/api/v1/auth/captcha/config', { auth: false, cache: 'no-store' })
      .then((value) => {
        const next = parseConfig(value);
        configRef.current = next;
        setConfig(next);
        return next;
      })
      .catch(() => {
        configRef.current = null;
        setConfig(null);
        return null;
      })
      .finally(() => { configRequestRef.current = null; });
    configRequestRef.current = request;
    return request;
  }, []);

  useEffect(() => { void ensureConfig(); }, [ensureConfig]);

  // Preload SDK quietly in the background when enabled so clicking feels instant.
  useEffect(() => {
    if (!active || !config) return;
    void loadSdk(config).catch(() => undefined);
    return () => {
      teardownInstance(instanceRef.current);
      instanceRef.current = undefined;
    };
  }, [active, config, locale]);

  const open = useCallback(async (): Promise<CaptchaErrorKey | null> => {
    const activeConfig = configRef.current ?? await ensureConfig();
    if (!activeConfig) return null;
    setOpening(true);
    try {
      await loadSdk(activeConfig);
      if (typeof window.initAliyunCaptcha !== 'function') {
        return 'auth.captchaNotReady';
      }
      teardownInstance(instanceRef.current);
      instanceRef.current = undefined;
      applyGlobalConfig(activeConfig);
      await window.initAliyunCaptcha({
        SceneId: activeConfig.scene_id,
        prefix: activeConfig.prefix,
        region: activeConfig.region || 'cn',
        mode: 'popup',
        element: '#aliyun-captcha-element',
        button: '#aliyun-captcha-trigger',
        immediate: true,
        captchaVerifyCallback: async (captchaVerifyParam: string): Promise<CaptchaOutcome> => {
          try { return await verifyRef.current(captchaVerifyParam); } catch { return { captchaResult: false, bizResult: false }; }
        },
        onBizResultCallback: () => undefined,
        getInstance: (value: CaptchaInstance) => { instanceRef.current = value; },
        slideStyle: { width: 320, height: 40 },
        language: getLocale() === 'zh-CN' ? 'cn' : 'en',
      });
      return null;
    } catch (reason: unknown) {
      return reason instanceof CaptchaScriptError ? 'auth.captchaSdkError' : 'auth.captchaLoadFailed';
    } finally {
      setOpening(false);
    }
  }, [ensureConfig]);

  return { enabled: config !== null, opening, open, ensureConfig };
}
