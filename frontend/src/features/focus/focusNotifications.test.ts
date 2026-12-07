import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestNotificationPermission, showBreakEndNotification, showFocusCompleteNotification } from './focusNotifications';

describe('focusNotifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('requestNotificationPermission', () => {
    it('should return true if permission is already granted', async () => {
      const mockNotification = {
        permission: 'granted' as NotificationPermission,
        requestPermission: vi.fn(),
      };
      // @ts-expect-error - Mocking Notification
      globalThis.Notification = mockNotification;

      const result = await requestNotificationPermission();

      expect(result).toBe(true);
      expect(mockNotification.requestPermission).not.toHaveBeenCalled();
    });

    it('should return false if permission is denied', async () => {
      const mockNotification = {
        permission: 'denied' as NotificationPermission,
        requestPermission: vi.fn(),
      };
      // @ts-expect-error - Mocking Notification
      globalThis.Notification = mockNotification;

      const result = await requestNotificationPermission();

      expect(result).toBe(false);
      expect(mockNotification.requestPermission).not.toHaveBeenCalled();
    });

    it('should request permission when default and return the result', async () => {
      const mockNotification = {
        permission: 'default' as NotificationPermission,
        requestPermission: vi.fn(async () => 'granted' as NotificationPermission),
      };
      // @ts-expect-error - Mocking Notification
      globalThis.Notification = mockNotification;

      const result = await requestNotificationPermission();

      expect(result).toBe(true);
      expect(mockNotification.requestPermission).toHaveBeenCalledOnce();
    });

    it('should return false when Notification is undefined', async () => {
      // @ts-expect-error - Removing Notification
      delete globalThis.Notification;

      const result = await requestNotificationPermission();

      expect(result).toBe(false);
    });

    it('should handle requestPermission errors gracefully', async () => {
      const mockNotification = {
        permission: 'default' as NotificationPermission,
        requestPermission: vi.fn(async () => {
          throw new Error('Permission request failed');
        }),
      };
      // @ts-expect-error - Mocking Notification
      globalThis.Notification = mockNotification;

      const result = await requestNotificationPermission();

      expect(result).toBe(false);
    });
  });

  describe('showFocusCompleteNotification', () => {
    it('should show notification when permission is granted', () => {
      const mockNotificationInstance = { close: vi.fn() };
      const MockNotificationClass = vi.fn(function() { return mockNotificationInstance; }) as unknown as typeof Notification;
      (MockNotificationClass as typeof Notification & { permission: NotificationPermission }).permission = 'granted';
      globalThis.Notification = MockNotificationClass;
      vi.useFakeTimers();

      showFocusCompleteNotification('Task A', '25分钟');

      expect(MockNotificationClass).toHaveBeenCalledWith('专注完成 · Focus Complete', {
        body: 'Task A\n25分钟',
        tag: 'dailyos-focus-complete',
        requireInteraction: false,
        silent: false,
      });

      vi.advanceTimersByTime(5000);
      expect(mockNotificationInstance.close).toHaveBeenCalled();

      vi.useRealTimers();
    });

    it('should not show notification when permission is not granted', () => {
      const MockNotificationClass = vi.fn() as unknown as typeof Notification;
      (MockNotificationClass as typeof Notification & { permission: NotificationPermission }).permission = 'denied';
      globalThis.Notification = MockNotificationClass;

      showFocusCompleteNotification('Task A', '25分钟');

      expect(MockNotificationClass).not.toHaveBeenCalled();
    });

    it('should not show notification when Notification is undefined', () => {
      // @ts-expect-error - Removing Notification
      delete globalThis.Notification;

      expect(() => showFocusCompleteNotification('Task A', '25分钟')).not.toThrow();
    });

    it('should gracefully handle Notification construction errors', () => {
      const MockNotificationClass = vi.fn(function() {
        throw new Error('Notification creation failed');
      }) as unknown as typeof Notification;
      (MockNotificationClass as typeof Notification & { permission: NotificationPermission }).permission = 'granted';
      globalThis.Notification = MockNotificationClass;

      expect(() => showFocusCompleteNotification('Task A', '25分钟')).not.toThrow();
    });
  });

  describe('showBreakEndNotification', () => {
    it('should show notification when permission is granted', () => {
      const mockNotificationInstance = { close: vi.fn() };
      const MockNotificationClass = vi.fn(function() { return mockNotificationInstance; }) as unknown as typeof Notification;
      (MockNotificationClass as typeof Notification & { permission: NotificationPermission }).permission = 'granted';
      globalThis.Notification = MockNotificationClass;
      vi.useFakeTimers();

      showBreakEndNotification();

      expect(MockNotificationClass).toHaveBeenCalledWith('休息结束 · Break Complete', {
        body: '休息时间到，准备开始新一轮专注吧',
        tag: 'dailyos-break-end',
        requireInteraction: false,
        silent: false,
      });

      vi.advanceTimersByTime(5000);
      expect(mockNotificationInstance.close).toHaveBeenCalled();

      vi.useRealTimers();
    });

    it('should not show notification when permission is not granted', () => {
      const MockNotificationClass = vi.fn() as unknown as typeof Notification;
      (MockNotificationClass as typeof Notification & { permission: NotificationPermission }).permission = 'default';
      globalThis.Notification = MockNotificationClass;

      showBreakEndNotification();

      expect(MockNotificationClass).not.toHaveBeenCalled();
    });
  });
});
