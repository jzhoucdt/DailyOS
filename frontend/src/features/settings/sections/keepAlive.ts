import { t } from '../../../i18n';
import { useCallback, useEffect, useState } from 'react';
import * as androidNative from '../../../native/androidBridge';
import { messageFor, type SettingsResult } from '../common';
import type { KeepAliveSnapshot } from '../summary/getSectionSummary';

export type KeepAliveStatus = KeepAliveSnapshot & { autoStartManufacturer?: string; manufacturer?: string };
type BridgeFn = (...args: unknown[]) => Promise<unknown>;

/** The parallel worker adds these helpers to androidBridge; resolve them lazily so this file compiles either way. */
export function bridgeFn(name: string): BridgeFn | undefined {
  const fn = (androidNative as unknown as Record<string, unknown>)[name];
  return typeof fn === 'function' ? fn as BridgeFn : undefined;
}

export function brandName(raw: string | undefined): string {
  const value = (raw ?? '').toLowerCase();
  const brands: [string, string][] = [['xiaomi', t('settings.deviceBrand.xiaomi')], ['redmi', t('settings.deviceBrand.xiaomi')], ['huawei', t('settings.deviceBrand.huawei')], ['honor', t('settings.deviceBrand.honor')], ['oppo', 'OPPO'], ['realme', 'realme'], ['oneplus', t('settings.deviceBrand.oneplus')], ['vivo', 'vivo'], ['iqoo', 'iQOO'], ['samsung', t('settings.deviceBrand.samsung')], ['meizu', t('settings.deviceBrand.meizu')]];
  return brands.find(([key]) => value.includes(key))?.[1] ?? (raw?.trim() || '');
}

export interface KeepAliveApi {
  status: KeepAliveStatus;
  refresh: () => Promise<void>;
}

/** One status source for the reminders page and the first-level summary; only active on Android. */
export function useKeepAliveStatus(enabled: boolean, notify: SettingsResult): KeepAliveApi {
  const [status, setStatus] = useState<KeepAliveStatus>({});

  const refresh = useCallback(async () => {
    const read = bridgeFn('getAndroidKeepAliveStatus');
    if (!read) return;
    try {
      const value = await read();
      if (value && typeof value === 'object') setStatus(value as KeepAliveStatus);
    } catch (error) { notify(messageFor(error)); }
  }, [notify]);

  useEffect(() => {
    if (!enabled) return undefined;
    void refresh();
    const again = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [enabled, refresh]);

  return { status, refresh };
}
