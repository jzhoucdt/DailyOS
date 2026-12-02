import { useEffect, useRef, useState } from 'react';

export interface AliyunConfig { prefix: string; scene_id: string; region: string }
export interface CaptchaOutcome { captchaResult: boolean; bizResult: boolean }

interface CaptchaInstance { destroy?: () => void }

declare global {
  interface Window {
    AliyunCaptchaConfig?: { region: string; prefix: string };
    initAliyunCaptcha?: (options: Record<string, unknown>) => Promise<unknown> | void;
    destroyCaptcha?: () => void;
  }
}

const sdkUrl = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
let sdkLoading: Promise<void> | null = null;

function applyGlobalConfig(config: AliyunConfig) {
  window.AliyunCaptchaConfig = { region: config.region || 'cn', prefix: config.prefix };
}

function loadSdk(config: AliyunConfig): Promise<void> {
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
      reject(new Error('人机验证组件加载失败，请检查网络或关闭拦截插件后重试。'));
    };
    document.head.appendChild(script);
  });
  return sdkLoading;
}

function teardownInstance(instance?: CaptchaInstance) {
  try { instance?.destroy?.(); } catch { /* Already torn down. */ }
  try { window.destroyCaptcha?.(); } catch { /* Already torn down. */ }
  document.getElementById('aliyunCaptcha-mask')?.remove();
  document.getElementById('aliyunCaptcha-window-popup')?.remove();
}

export function useAliyunCaptcha(config: AliyunConfig | undefined, verify: (param: string) => Promise<CaptchaOutcome>) {
  const [opening, setOpening] = useState(false);
  const verifyRef = useRef(verify);
  const instanceRef = useRef<CaptchaInstance | undefined>(undefined);

  useEffect(() => { verifyRef.current = verify; });

  // Preload SDK quietly in the background when enabled so clicking feels instant.
  useEffect(() => {
    if (!config) return;
    void loadSdk(config).catch(() => undefined);
    return () => {
      teardownInstance(instanceRef.current);
      instanceRef.current = undefined;
    };
  }, [config]);

  async function open(): Promise<string | null> {
    const activeConfig = config;
    if (!activeConfig) return null;
    setOpening(true);
    try {
      await loadSdk(activeConfig);
      if (typeof window.initAliyunCaptcha !== 'function') {
        return '人机验证组件未就绪，请刷新页面后重试。';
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
        language: 'cn',
      });
      document.getElementById('aliyun-captcha-trigger')?.click();
      return null;
    } catch (reason: unknown) {
      return reason instanceof Error ? reason.message : '人机验证组件加载失败，请重试。';
    } finally {
      setOpening(false);
    }
  }

  return { enabled: config !== null, opening, open };
}
