import { listen } from '@tauri-apps/api/event';
import { setTauriEventListener } from '../src/native/tauriBridge';

setTauriEventListener(listen);
