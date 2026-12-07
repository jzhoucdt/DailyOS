import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useFocusSession } from './useFocusSession';
import * as runtime from '../../runtime';
import type { FocusSession } from '../../types/domain';
import { useI18nStore } from '../../i18n';

// Mock runtime methods
vi.mock('../../runtime', async () => {
  const actual = await vi.importActual('../../runtime');
  return {
    ...actual,
    upsertEntity: vi.fn(),
    deleteEntity: vi.fn(),
    useEntities: vi.fn((_entityType: string) => []),
    describeError: vi.fn((error) => String(error)),
  };
});

// Mock haptics
vi.mock('../../lib/haptics', () => ({
  haptics: { fire: vi.fn() },
}));

// Mock audio and notifications
vi.mock('./focusAudio', () => ({
  playCompletionChime: vi.fn(),
  playBreakEndChime: vi.fn(),
}));

vi.mock('./focusNotifications', () => ({
  requestNotificationPermission: vi.fn(),
  showFocusCompleteNotification: vi.fn(),
  showBreakEndNotification: vi.fn(),
}));

// Mock localStorage for live note drafts
const mockStorage: Record<string, string> = {};
beforeEach(() => {
  Object.keys(mockStorage).forEach(key => delete mockStorage[key]);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) => mockStorage[key] ?? null);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key, value) => { mockStorage[key] = value; });
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => { delete mockStorage[key]; });
  useI18nStore.getState().setLanguage('zh-CN');
});

afterEach(() => {
  vi.clearAllMocks();
  useI18nStore.getState().setLanguage('system');
});

function mockFocusSession(partial: Partial<FocusSession>): FocusSession {
  return {
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
    id: 'mock-session',
    userId: 'mock-user',
    taskId: null,
    mode: 'pomodoro',
    status: 'running',
    plannedMinutes: 25,
    actualSeconds: 0,
    note: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    ...partial,
  };
}

describe('useFocusSession - Completion behavior', () => {
  it('should trigger completion modal for pomodoro mode', async () => {
    const pomodoroSession = mockFocusSession({
      id: 'session-pomodoro',
      taskId: 'task-1',
      mode: 'pomodoro',
      plannedMinutes: 25,
      startedAt: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    });

    vi.mocked(runtime.useEntities).mockReturnValue([pomodoroSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    const { result } = renderHook(() => useFocusSession());

    await act(async () => {
      await result.current.finish(pomodoroSession, 'completed');
    });

    // Should set completionState for pomodoro
    expect(result.current.completionState).toBeTruthy();
    expect(result.current.completionState?.sessionId).toBe('session-pomodoro');

    // Should NOT show toast
    expect(result.current.toast).toBe('');
  });

  it('should NOT trigger completion modal for stopwatch mode', async () => {
    const stopwatchSession = mockFocusSession({
      id: 'session-stopwatch',
      mode: 'stopwatch',
      plannedMinutes: null,
      startedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    });

    vi.mocked(runtime.useEntities).mockReturnValue([stopwatchSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    const { result } = renderHook(() => useFocusSession());

    await act(async () => {
      await result.current.finish(stopwatchSession, 'completed');
    });

    // Should NOT set completionState for stopwatch
    expect(result.current.completionState).toBeNull();

    // Should show toast instead
    expect(result.current.toast).toContain('完成');
  });

  it('should show toast for stopwatch completion with correct i18n key', async () => {
    const stopwatchSession = mockFocusSession({
      id: 'session-stopwatch-2',
      mode: 'stopwatch',
      plannedMinutes: null,
      startedAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    });

    vi.mocked(runtime.useEntities).mockReturnValue([stopwatchSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    const { result } = renderHook(() => useFocusSession());

    await act(async () => {
      await result.current.finish(stopwatchSession, 'completed');
    });

    // Verify toast message uses the sessionComplete key
    expect(result.current.toast).toBe('本轮专注完成');
  });

  it('should NOT show completion modal when abandoning (regardless of mode)', async () => {
    const pomodoroSession = mockFocusSession({
      id: 'session-abandon',
      taskId: 'task-1',
      startedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    });

    vi.mocked(runtime.useEntities).mockReturnValue([pomodoroSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    const { result } = renderHook(() => useFocusSession());

    await act(async () => {
      await result.current.finish(pomodoroSession, 'abandoned');
    });

    // Should NOT set completionState when abandoning
    expect(result.current.completionState).toBeNull();
    expect(result.current.toast).toBe('');
  });

  it('should handle pomodoro auto-completion correctly', async () => {
    const now = Date.now();
    const pomodoroSession = mockFocusSession({
      id: 'session-auto',
      taskId: 'task-auto',
      startedAt: new Date(now - 25 * 60 * 1000 - 1000).toISOString(), // Started 25min + 1s ago
    });

    vi.mocked(runtime.useEntities).mockReturnValue([pomodoroSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    renderHook(() => useFocusSession());

    // Wait for auto-finish to trigger
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
    });

    // Should have called upsertEntity to finish the session
    expect(runtime.upsertEntity).toHaveBeenCalled();
  });

  it('should start break after pomodoro completion if user clicks start break', async () => {
    const pomodoroSession = mockFocusSession({
      id: 'session-break-test',
      taskId: 'task-break',
      startedAt: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    });

    vi.mocked(runtime.useEntities).mockReturnValue([pomodoroSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    const { result } = renderHook(() => useFocusSession());

    await act(async () => {
      await result.current.finish(pomodoroSession, 'completed');
    });

    expect(result.current.completionState).toBeTruthy();

    // User starts a 5-minute break
    await act(async () => {
      result.current.dismissCompletion();
      result.current.startBreak(5);
    });

    expect(result.current.completionState).toBeNull();
    expect(result.current.breakState.active).toBe(true);
    if (result.current.breakState.active) {
      expect(result.current.breakState.plannedMinutes).toBe(5);
    }
  });

  it('should dismiss completion modal without starting break if user skips', async () => {
    const pomodoroSession = mockFocusSession({
      id: 'session-skip-test',
      startedAt: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    });

    vi.mocked(runtime.useEntities).mockReturnValue([pomodoroSession]);
    vi.mocked(runtime.upsertEntity as any).mockResolvedValue(undefined);

    const { result } = renderHook(() => useFocusSession());

    await act(async () => {
      await result.current.finish(pomodoroSession, 'completed');
    });

    expect(result.current.completionState).toBeTruthy();

    // User skips break
    await act(async () => {
      result.current.dismissCompletion();
    });

    expect(result.current.completionState).toBeNull();
    expect(result.current.breakState.active).toBe(false);
  });
});
