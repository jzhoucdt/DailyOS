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
  return { result, send, onCreate, onMove, onOpenTask, capture: viewport.setPointerCapture };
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

describe('timeline pen input', () => {
  describe.each(['task', 'blank'] as const)('%s', surface => {
    it.each([0, 9, 10])('treats %ipx of pen movement as a tap at the original point', distance => {
      const { send, result, capture, onOpenTask, onMove, onCreate } = setup(surface);
      send('onPointerMove', distance);
      expect(result.current.flight).toBeNull();
      expect(result.current.creation).toBeNull();
      expect(capture).not.toHaveBeenCalled();
      send('onPointerUp', distance);
      expect(onMove).not.toHaveBeenCalled();
      if (surface === 'task') {
        expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('task-1');
        expect(onCreate).not.toHaveBeenCalled();
      } else {
        expect(onCreate).toHaveBeenCalledExactlyOnceWith({ day: 0, start: 600, end: 660 });
        expect(onOpenTask).not.toHaveBeenCalled();
      }
    });

    it('measures diagonal jitter from the initial press throughout a tap', () => {
      const { send, capture, onOpenTask, onCreate } = setup(surface);
      send('onPointerMove', -8, -6);
      act(() => { vi.advanceTimersByTime(250); });
      send('onPointerMove', 8, 6);
      send('onPointerUp', 8, 6);
      expect(capture).not.toHaveBeenCalled();
      expect(surface === 'task' ? onOpenTask : onCreate).toHaveBeenCalledTimes(1);
    });

    it('cancels a pending tap on leave and accepts a new pointer', () => {
      const { send, onOpenTask, onCreate } = setup(surface);
      send('onPointerLeave');
      send('onPointerUp');
      expect(onOpenTask).not.toHaveBeenCalled();
      expect(onCreate).not.toHaveBeenCalled();
      send('onPointerDown', 0, 0, 2);
      send('onPointerUp', 0, 0, 2);
      expect(surface === 'task' ? onOpenTask : onCreate).toHaveBeenCalledTimes(1);
    });
  });

  it('moves a task immediately beyond 10px and keeps the grab offset through leave', () => {
    const { send, result, capture, onMove, onOpenTask } = setup('task');
    send('onPointerMove', 10);
    send('onPointerMove', 11);
    expect(capture).toHaveBeenCalledWith(1);
    expect(result.current.flight?.phase).toBe('drag');
    send('onPointerLeave', 11);
    send('onPointerUp', 45);
    expect(onMove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'task-1' }), { day: 0, start: 630, end: 690 }, { day: 0, start: 585, end: 645 },
    );
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it('previews and commits a dragged blank range without waiting for a hold', () => {
    const { send, result, onCreate } = setup('blank');
    send('onPointerMove', 11);
    expect(result.current.creation?.range).toEqual({ day: 0, start: 600, end: 615 });
    send('onPointerMove', 30);
    expect(onCreate).not.toHaveBeenCalled();
    send('onPointerUp', 30);
    expect(onCreate).toHaveBeenCalledExactlyOnceWith({ day: 0, start: 600, end: 630 });
    expect(result.current.creation).toBeNull();
  });

  it('preserves the 8px mouse threshold and native touch scrolling', () => {
    const mouse = setup('blank', 'mouse');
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
