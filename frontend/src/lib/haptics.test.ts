import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
describe('haptics', () => {
 const vibrate = vi.fn(() => true);
 beforeEach(() => { vi.resetModules(); vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout','performance'] }); localStorage.clear(); vibrate.mockClear(); Object.defineProperty(navigator,'vibrate',{configurable:true,value:vibrate}); });
 afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator,'vibrate'); });
 it.each([['drop',8],['cancel',[6,30,6]]] as const)('coalesces lift -> tick* -> %s',async (last, pattern) => { const {haptics}=await import('./haptics'); haptics.fire('lift'); vi.advanceTimersByTime(40); haptics.fire('tick'); haptics.fire('tick'); haptics.fire(last); vi.advanceTimersByTime(29); expect(vibrate.mock.calls).toEqual([[12],[4]]); vi.advanceTimersByTime(1); expect(vibrate.mock.calls).toEqual([[12],[4],[pattern]]); });
 it('persists haptics toggle and clears queued work on disable',async () => { const {haptics,setHapticsEnabled}=await import('./haptics'); haptics.fire('lift'); haptics.fire('tick'); setHapticsEnabled(false); vi.advanceTimersByTime(30); haptics.fire('success'); expect(vibrate.mock.calls).toEqual([[12]]); vi.resetModules(); const fresh=await import('./haptics'); fresh.haptics.fire('success'); expect(vibrate).toHaveBeenCalledTimes(1); fresh.setHapticsEnabled(true); fresh.haptics.fire('success'); expect(vibrate).toHaveBeenLastCalledWith([10,40,14]); });
 it('uses Android Capacitor haptics',async () => { const impact=vi.fn().mockResolvedValue(undefined), selectionChanged=vi.fn().mockResolvedValue(undefined), notification=vi.fn().mockResolvedValue(undefined); vi.stubGlobal('Capacitor',{getPlatform:()=> 'android',Plugins:{Haptics:{impact,selectionChanged,notification}}}); const {haptics}=await import('./haptics'); for(const kind of ['lift','tick','drop','success','cancel'] as const){haptics.fire(kind);vi.advanceTimersByTime(30);} expect(impact.mock.calls).toEqual([[{style:'MEDIUM'}],[{style:'LIGHT'}]]); expect(selectionChanged).toHaveBeenCalledOnce(); expect(notification.mock.calls).toEqual([[{type:'SUCCESS'}],[{type:'WARNING'}]]); expect(vibrate).not.toHaveBeenCalled(); });
 it.each(['HapticsPlugin', 'Haptics', 'DailyNotification'])('uses fireHaptic on %s before the standard plugin', async (name) => {
   const fireHaptic = vi.fn().mockResolvedValue({ performed: true });
   const impact = vi.fn().mockResolvedValue(undefined);
   const native = { fireHaptic, impact };
   vi.stubGlobal('Capacitor', { getPlatform: () => 'android', Plugins: { Haptics: { impact }, [name]: native } });
   const { haptics } = await import('./haptics');
   haptics.fire('lift');
   await Promise.resolve();
   expect(fireHaptic).toHaveBeenCalledExactlyOnceWith({ kind: 'lift' });
   expect(impact).not.toHaveBeenCalled();
   expect(vibrate).not.toHaveBeenCalled();
 });
 it('tries the standard plugin after the custom bridge rejects', async () => {
   const fireHaptic = vi.fn().mockRejectedValue(new Error('unavailable'));
   const impact = vi.fn().mockResolvedValue(undefined);
   vi.stubGlobal('Capacitor', { getPlatform: () => 'android', Plugins: { Haptics: { fireHaptic, impact } } });
   const { haptics } = await import('./haptics');
   haptics.fire('drop');
   await Promise.resolve();
   expect(impact).toHaveBeenCalledExactlyOnceWith({ style: 'LIGHT' });
   expect(vibrate).not.toHaveBeenCalled();
 });
 it('falls back when native haptics reject and no-ops on Tauri',async () => { const impact=vi.fn().mockRejectedValue(new Error('offline')); vi.stubGlobal('Capacitor',{getPlatform:()=> 'android',Plugins:{Haptics:{impact}}}); const {haptics}=await import('./haptics'); haptics.fire('lift'); await Promise.resolve(); expect(vibrate).toHaveBeenCalledWith(12); vi.stubGlobal('__TAURI_INTERNALS__',{invoke:vi.fn()}); haptics.fire('drop'); vi.runAllTimers(); expect(vibrate).toHaveBeenCalledTimes(1); });
});
