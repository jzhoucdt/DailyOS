import './nativeFetch';
import './nativeEvents';

await import('../src/main');

const bridge = await import('../src/native/tauriBridge');
const { getLocale, useI18nStore } = await import('../src/i18n');
const syncLocale = () => { void bridge.setDesktopLocale(getLocale()).catch(() => undefined); };
syncLocale();
const stopLocaleSync = useI18nStore.subscribe((state, previous) => {
  if (state.locale !== previous.locale) syncLocale();
});
if (import.meta.hot) import.meta.hot.dispose(stopLocaleSync);
await bridge.installTauriMainListeners();
