import './nativeFetch';

await import('../src/main');

const bridge = await import('../src/native/tauriBridge');
await bridge.installTauriMainListeners();
