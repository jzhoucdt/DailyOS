import { act, cleanup, renderHook } from '@testing-library/react';
import type { PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../types/domain';
import { useTimelineInteraction } from './useTimelineInteraction';

vi.mock('../../lib/haptics', () => ({ haptics: { fire: vi.fn() } }));

function setup(surface: 'task' | 'blank', pointerType: PointerEvent['pointerType'] = 'pen') {
  const viewport = document.createElement('div');
  const card = document.createElement('div');
  const task = { id: 'task-1' } as Task;
  card.dataset.taskId = task.id;
  viewport.append(card);
  viewport.setPointerCapture = vi.fn();
  const item = { task, range: { start: 585, end: 645 }, label: 'Meeting', color: 'blue', opacity: 1 };
  const onCreate = vi.fn();
  const onMove = vi.fn();
  const onOpenTask = vi.fn();
  const { result } = renderHook(() => useTimelineInteraction({
    viewport: { current: viewport }, tier: 1, tasks: [[item]],
    locate: point => ({ day: 0, minute: point.y }),
    slotBounds: () => undefined, expand: vi.fn(), zoomHeight: 60, onPinch: vi.fn(),
    onCreate, onMove, onOpenTask, onPage: vi.fn(),
  }));
  function send(handler: keyof typeof result.current.handlers, dy = 0, dx = 0, pointerId = 1) {
    const event: Partial<PointerEvent<HTMLDivElement>> = {
      pointerId, pointerType, button: 0, clientX: 100 + dx, clientY: 600 + dy,
      currentTarget: viewport, target: surface === 'task' ? card : viewport,
    };
    act(() => result.current.handlers[handler](event as PointerEvent<HTMLDivElement>));
  }
  send('onPointerDown');
  const clickTask = () => act(() => result.current.handleTaskClick(task.id));
  return { result, send, clickTask, onCreate, onMove, onOpenTask, capture: viewport.setPointerCapture };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('timeline pointer input', () => {
  describe.each(['task', 'blank'] as const)('%s', surface => {
    it.each([0, 12, 15, 16])('treats %ipx of pen movement as a tap at the original point', distance => {
      const { send, clickTask, result, capture, onOpenTask, onMove, onCreate } = setup(surface);
      send('onPointerMove', distance);
      expect(result.current.flight).toBeNull();
      expect(result.current.creation).toBeNull();
      expect(capture).not.toHaveBeenCalled();
      send('onPointerUp', distance);
      expect(onMove).not.toHaveBeenCalled();
      if (surface === 'task') {
        expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('task-1');
        clickTask();
        expect(onOpenTask).toHaveBeenCalledTimes(1);
        expect(onCreate).not.toHaveBeenCalled();
      } else {
        expect(onCreate).toHaveBeenCalledExactlyOnceWith({ day: 0, start: 600, end: 660 });
        expect(onOpenTask).not.toHaveBeenCalled();
      }
    });

    it('keeps a pen tap through leave and diagonal jitter until pointerup', () => {
      const { send, clickTask, capture, onOpenTask, onCreate } = setup(surface);
      send('onPointerMove', -12, -9);
      send('onPointerLeave', -12, -9);
      act(() => { vi.advanceTimersByTime(250); });
      send('onPointerMove', 12, 9);
      const onTap = surface === 'task' ? onOpenTask : onCreate;
      expect(onTap).not.toHaveBeenCalled();
      send('onPointerUp', 12, 9);
      expect(capture).not.toHaveBeenCalled();
      expect(onTap).toHaveBeenCalledTimes(1);
      if (surface === 'task') {
        clickTask();
        expect(onOpenTask).toHaveBeenCalledTimes(1);
      }
    });

    it('cancels a pending mouse tap on leave and accepts a new pointer', () => {
      const { send, onOpenTask, onCreate } = setup(surface, 'mouse');
      send('onPointerLeave');
      send('onPointerUp');
      expect(onOpenTask).not.toHaveBeenCalled();
      expect(onCreate).not.toHaveBeenCalled();
      send('onPointerDown', 0, 0, 2);
      send('onPointerUp', 0, 0, 2);
      expect(surface === 'task' ? onOpenTask : onCreate).toHaveBeenCalledTimes(1);
    });
  });

  it('allows a fallback task click after pen cancellation', () => {
    const { send, clickTask, onOpenTask, onMove } = setup('task');
    send('onPointerMove', 14);
    send('onPointerCancel', 14);
    expect(onOpenTask).not.toHaveBeenCalled();
    clickTask();
    expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('task-1');
    expect(onMove).not.toHaveBeenCalled();
  });

  it('starts a pen drag at 17px, keeps the offset through leave and ignores the trailing click', () => {
    const { send, clickTask, result, capture, onMove, onOpenTask } = setup('task');
    send('onPointerMove', 16);
    expect(capture).not.toHaveBeenCalled();
    send('onPointerMove', 17);
    expect(capture).toHaveBeenCalledWith(1);
    expect(result.current.flight?.phase).toBe('drag');
    send('onPointerLeave', 17);
    send('onPointerUp', 45);
    clickTask();
    expect(onMove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'task-1' }), { day: 0, start: 630, end: 690 }, { day: 0, start: 585, end: 645 },
    );
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it.each(['stationary hold', 'drag back to origin'])('clears flight after a %s and accepts the next tap immediately', gesture => {
    const { send, clickTask, result, onOpenTask, onMove } = setup('task');
    if (gesture === 'stationary hold') act(() => { vi.advanceTimersByTime(350); });
    else send('onPointerMove', 30);
    expect(result.current.flight?.phase).toBe('drag');
    send('onPointerUp');
    expect(result.current.flight).toBeNull();
    clickTask();
    expect(onMove).not.toHaveBeenCalled();
    expect(onOpenTask).not.toHaveBeenCalled();
    send('onPointerDown', 0, 0, 2);
    send('onPointerUp', 0, 0, 2);
    expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('task-1');
  });

  it('expires task click suppression 500ms after a pen tap', () => {
    const { send, clickTask, onOpenTask } = setup('task');
    send('onPointerUp');
    act(() => { vi.advanceTimersByTime(499); });
    clickTask();
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(1); });
    clickTask();
    expect(onOpenTask).toHaveBeenCalledTimes(2);
  });

  it('previews and commits a dragged blank range without waiting for a hold', () => {
    const { send, result, onCreate } = setup('blank');
    send('onPointerMove', 17);
    expect(result.current.creation?.range).toEqual({ day: 0, start: 600, end: 615 });
    send('onPointerMove', 30);
    expect(onCreate).not.toHaveBeenCalled();
    send('onPointerUp', 30);
    expect(onCreate).toHaveBeenCalledExactlyOnceWith({ day: 0, start: 600, end: 630 });
    expect(result.current.creation).toBeNull();
  });

  it.each(['mouse', 'touch'] as const)('opens a %s task tap once including the trailing click', pointerType => {
    const { send, clickTask, onOpenTask } = setup('task', pointerType);
    send('onPointerUp');
    expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('task-1');
    clickTask();
    expect(onOpenTask).toHaveBeenCalledTimes(1);
  });

  it('preserves the 8px mouse threshold and native touch scrolling', () => {
    const mouse = setup('blank', 'mouse');
    mouse.send('onPointerMove', 8);
    expect(mouse.result.current.creation).toBeNull();
    mouse.send('onPointerMove', 9);
    expect(mouse.result.current.creation).not.toBeNull();
    mouse.send('onPointerCancel');
    const touch = setup('blank', 'touch');
    touch.send('onPointerMove', 11);
    touch.send('onPointerUp');
    expect(touch.capture).not.toHaveBeenCalled();
    expect(touch.onCreate).not.toHaveBeenCalled();
  });
});
