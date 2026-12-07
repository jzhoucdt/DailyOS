import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusCompletionModal } from './FocusCompletionModal';
import { useI18nStore } from '../../i18n';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
afterEach(() => useI18nStore.getState().setLanguage('system'));

describe('FocusCompletionModal', () => {
  let container: HTMLElement;
  let root: Root;
  let onStartBreak: (minutes: number) => void;
  let onSkipBreak: () => void;

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    onStartBreak = vi.fn();
    onSkipBreak = vi.fn();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  it('should render all three break duration buttons with correct numbers', async () => {
    await act(async () => {
      root.render(
        <FocusCompletionModal
          title="Test Task"
          duration="25 分钟"
          onStartBreak={onStartBreak}
          onSkipBreak={onSkipBreak}
        />
      );
    });

    const buttons = container.querySelectorAll('button');
    // Find the 3 break preset buttons (5, 10, 15 minutes)
    const breakButtons = Array.from(buttons).filter(btn =>
      btn.textContent?.includes('分钟') || btn.textContent?.includes('min')
    );

    expect(breakButtons.length).toBe(3);

    // Check that each button contains the actual number and "分钟" or "min" text
    // The buttons should show: "5 分钟", "10 分钟", "15 分钟" (Chinese)
    // or "5 min", "10 min", "15 min" (English)
    const texts = breakButtons.map(btn => btn.textContent?.trim() || '');

    // Verify numbers are present (not just "分钟", "分钟", "分钟")
    expect(texts[0]).toMatch(/5.*(?:分钟|min)/);
    expect(texts[1]).toMatch(/10.*(?:分钟|min)/);
    expect(texts[2]).toMatch(/15.*(?:分钟|min)/);

    // Ensure no button contains only "分钟" or "min" without a number
    texts.forEach(text => {
      expect(text).not.toBe('分钟');
      expect(text).not.toBe('min');
    });
  });

  it('should format break buttons correctly in Chinese', async () => {
    // Force Chinese locale temporarily by mocking the i18n hook
    await act(async () => {
      root.render(
        <FocusCompletionModal
          title="测试任务"
          duration="25 分钟"
          onStartBreak={onStartBreak}
          onSkipBreak={onSkipBreak}
        />
      );
    });

    const buttons = container.querySelectorAll('button');
    const breakButtons = Array.from(buttons).filter(btn =>
      btn.textContent?.includes('分钟')
    );

    expect(breakButtons.length).toBe(3);
    // Should render as "5 分钟", "10 分钟", "15 分钟"
    expect(breakButtons[0]?.textContent).toContain('5');
    expect(breakButtons[0]?.textContent).toContain('分钟');
    expect(breakButtons[1]?.textContent).toContain('10');
    expect(breakButtons[1]?.textContent).toContain('分钟');
    expect(breakButtons[2]?.textContent).toContain('15');
    expect(breakButtons[2]?.textContent).toContain('分钟');
  });

  it('should format break buttons correctly in English', async () => {
    useI18nStore.getState().setLanguage('en-US');

    await act(async () => {
      root.render(
        <FocusCompletionModal
          title="Test Task"
          duration="25 min"
          onStartBreak={onStartBreak}
          onSkipBreak={onSkipBreak}
        />
      );
    });

    const buttons = container.querySelectorAll('button');
    const breakButtons = Array.from(buttons).filter(btn =>
      btn.textContent?.includes('min') && !btn.textContent?.includes('Start')
    );

    expect(breakButtons.length).toBe(3);
    // Should render as "5 min", "10 min", "15 min"
    expect(breakButtons[0]?.textContent).toContain('5');
    expect(breakButtons[0]?.textContent).toContain('min');
    expect(breakButtons[1]?.textContent).toContain('10');
    expect(breakButtons[1]?.textContent).toContain('min');
    expect(breakButtons[2]?.textContent).toContain('15');
    expect(breakButtons[2]?.textContent).toContain('min');

    useI18nStore.getState().setLanguage('zh-CN');
  });

  it('should call onStartBreak with selected duration when start break button is clicked', async () => {
    await act(async () => {
      root.render(
        <FocusCompletionModal
          title="Test Task"
          duration="25 分钟"
          onStartBreak={onStartBreak}
          onSkipBreak={onSkipBreak}
        />
      );
    });

    // Click on 10 minutes button
    const buttons = container.querySelectorAll('button');
    const breakButtons = Array.from(buttons).filter(btn =>
      btn.textContent?.includes('分钟') || btn.textContent?.includes('min')
    );

    const tenMinButton = breakButtons[1];
    if (!tenMinButton) throw new Error('10 minutes button not found');

    await act(async () => {
      tenMinButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    // Find and click the "Start Break" button
    const allButtons = container.querySelectorAll('button');
    const startBreakButton = Array.from(allButtons).find(btn =>
      btn.textContent?.includes('开始休息') || btn.textContent?.includes('Start break')
    );

    if (!startBreakButton) throw new Error('Start break button not found');

    await act(async () => {
      startBreakButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onStartBreak).toHaveBeenCalledWith(10);
  });

  it('should call onSkipBreak when skip button is clicked', async () => {
    await act(async () => {
      root.render(
        <FocusCompletionModal
          title="Test Task"
          duration="25 分钟"
          onStartBreak={onStartBreak}
          onSkipBreak={onSkipBreak}
        />
      );
    });

    const buttons = container.querySelectorAll('button');
    const skipButton = Array.from(buttons).find(btn =>
      btn.textContent?.includes('跳过休息') || btn.textContent?.includes('Skip break')
    );

    expect(skipButton).toBeTruthy();

    if (!skipButton) throw new Error('Skip button not found');

    await act(async () => {
      skipButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onSkipBreak).toHaveBeenCalled();
  });

  it('should default to 5 minutes break duration', async () => {
    await act(async () => {
      root.render(
        <FocusCompletionModal
          title="Test Task"
          duration="25 分钟"
          onStartBreak={onStartBreak}
          onSkipBreak={onSkipBreak}
        />
      );
    });

    const buttons = container.querySelectorAll('button');
    const startBreakButton = Array.from(buttons).find(btn =>
      btn.textContent?.includes('开始休息') || btn.textContent?.includes('Start break')
    );

    if (!startBreakButton) throw new Error('Start break button not found');

    await act(async () => {
      startBreakButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(onStartBreak).toHaveBeenCalledWith(5);
  });
});
