import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import type { FocusSession } from '../../types/domain';
import { FocusLivePane } from './FocusLivePane';
import { formatDuration } from './focusStats';

const minute = 60_000;
const hourHeight = 52;
const start = new Date(2026, 11, 7, 14, 20).getTime();
const startIso = new Date(start).toISOString();

const stopwatch: FocusSession = {
  id: 'session-1',
  userId: 'user-1',
  version: 1,
  createdAt: startIso,
  updatedAt: startIso,
  deletedAt: null,
  mode: 'stopwatch',
  status: 'running',
  plannedMinutes: null,
  actualSeconds: 0,
  taskId: null,
  note: null,
  startedAt: startIso,
  endedAt: null,
};

function renderPane(session: FocusSession, props: Partial<ComponentProps<typeof FocusLivePane>> = {}) {
  const paneProps = {
    session,
    tasks: [],
    sessions: [],
    habits: [],
    habitLinks: {},
    note: '',
    onNoteChange: () => {},
    onOpen: () => {},
    ...props,
  };
  const view = render(<FocusLivePane {...paneProps} now={props.now ?? start} />);
  return (now: number) => view.rerender(<FocusLivePane {...paneProps} now={now} />);
}

function position(element: HTMLElement) {
  return Number.parseFloat(element.style.top);
}

function height(element: HTMLElement) {
  return Number.parseFloat(element.style.height);
}

function hourTop(label: string) {
  return position(screen.getByText(label).parentElement!);
}

describe('FocusLivePane timeline rendering', () => {
  afterEach(cleanup);

  it('starts a stopwatch as an unlabeled 2px line ending at the red now-line', () => {
    renderPane(stopwatch);

    const block = screen.getByTestId('live-block');
    const nowLine = screen.getByTestId('now-line');

    expect(height(block)).toBe(2);
    expect(block.classList.contains('rounded-[2px]')).toBe(true);
    expect(block.textContent).toBe('');
    expect(position(block) + height(block)).toBeCloseTo(position(nowLine));
    expect(nowLine.classList.contains('-translate-y-1/2')).toBe(true);
    expect(nowLine.classList.contains('pointer-events-none')).toBe(true);
  });

  it('grows from the stopwatch start and adds its label once the block fits it', () => {
    const tick = renderPane(stopwatch, { now: start + 20 * minute });
    const block = screen.getByTestId('live-block');
    const expectedStart = hourTop('14:00') + hourHeight / 3;

    expect(height(block)).toBeLessThan(18);
    expect(block.textContent).toBe('');
    expect(position(block)).toBeCloseTo(expectedStart);

    tick(start + 21 * minute);

    expect(height(block)).toBeCloseTo(21 * hourHeight / 60);
    expect(position(block)).toBeCloseTo(expectedStart);
    expect(position(block) + height(block)).toBeCloseTo(position(screen.getByTestId('now-line')));
    expect(block.classList.contains('rounded-[4px]')).toBe(true);
    expect(block.classList.contains('overflow-hidden')).toBe(true);
    expect(within(block).getByText(t('views.focus.focusing')).classList.contains('truncate')).toBe(true);
  });

  it('shows a running pomodoro through its planned end, with the red line at the progress split', () => {
    renderPane({ ...stopwatch, mode: 'pomodoro', plannedMinutes: 300 }, { now: start + 5 * minute });

    const block = screen.getByTestId('live-block');
    const elapsed = within(block).getByTestId('live-elapsed');
    const remaining = within(block).getByTestId('live-remaining');
    const plannedEnd = hourTop('19:00') + hourHeight / 3;

    expect(position(block)).toBeCloseTo(hourTop('14:00') + hourHeight / 3);
    expect(height(block)).toBeCloseTo(5 * hourHeight);
    expect(height(elapsed)).toBeCloseTo(5 * hourHeight / 60);
    expect(position(remaining)).toBeCloseTo(height(elapsed));
    expect(height(remaining)).toBeCloseTo(295 * hourHeight / 60);
    expect(position(block) + height(elapsed)).toBeCloseTo(position(screen.getByTestId('now-line')));
    expect(position(block) + height(block)).toBeCloseTo(plannedEnd);
    expect(height(block.parentElement!)).toBeGreaterThanOrEqual(plannedEnd);
    expect(within(block).getByText(t('views.focus.focusing')).classList.contains('truncate')).toBe(true);
  });

  it('keeps a short pomodoro unlabeled even when it shows elapsed and remaining time', () => {
    renderPane({ ...stopwatch, mode: 'pomodoro', plannedMinutes: 15 }, { now: start + 5 * minute });

    const block = screen.getByTestId('live-block');

    expect(height(block)).toBeCloseTo(13);
    expect(block.textContent).toBe('');
  });

  it.each([
    { mode: 'stopwatch', plannedMinutes: null, displayMinutes: 10 },
    { mode: 'pomodoro', plannedMinutes: 25, displayMinutes: 25 },
  ] as const)('keeps a paused $mode at its original time as the clock moves', ({ mode, plannedMinutes, displayMinutes }) => {
    const tick = renderPane({
      ...stopwatch,
      mode,
      plannedMinutes,
      status: 'paused',
      actualSeconds: 10 * 60,
    }, { now: start + 11 * minute });
    const block = screen.getByTestId('live-block');
    const nowLine = screen.getByTestId('now-line');
    const startOffset = hourHeight / 3;

    expect(position(block) - hourTop('14:00')).toBeCloseTo(startOffset);
    expect(height(block)).toBeCloseTo(displayMinutes * hourHeight / 60);
    const nowOffset = position(nowLine) - hourTop('14:00');

    tick(start + 45 * minute);

    expect(position(block) - hourTop('14:00')).toBeCloseTo(startOffset);
    expect(height(block)).toBeCloseTo(displayMinutes * hourHeight / 60);
    expect(position(nowLine) - hourTop('14:00')).toBeGreaterThan(nowOffset);
    if (mode === 'pomodoro') {
      const elapsed = within(block).getByTestId('live-elapsed');
      const remaining = within(block).getByTestId('live-remaining');
      expect(height(elapsed)).toBeCloseTo(10 * hourHeight / 60);
      expect(position(remaining)).toBeCloseTo(height(elapsed));
      expect(height(remaining)).toBeCloseTo(15 * hourHeight / 60);
    }
  });

  it('scrolls to the red line on mount and preserves a user-selected position across ticks', () => {
    const tick = renderPane(stopwatch);
    const timeline = screen.getByTestId('timeline-scroll');

    expect(timeline.scrollTop).toBeCloseTo(position(screen.getByTestId('now-line')) - 2 * hourHeight);

    fireEvent.wheel(timeline, { deltaY: 42 });
    timeline.scrollTop = 42;
    fireEvent.scroll(timeline);
    tick(start + 3 * minute);

    expect(timeline.scrollTop).toBe(42);
  });

  it('shows completed sessions with their actual height and opens their details on click', () => {
    const completed: FocusSession = {
      ...stopwatch,
      id: 'completed-1',
      status: 'completed',
      actualSeconds: 25 * 60,
      startedAt: new Date(start - 40 * minute).toISOString(),
      endedAt: new Date(start - 15 * minute).toISOString(),
    };
    const shortCompleted: FocusSession = {
      ...completed,
      id: 'completed-2',
      actualSeconds: 60,
      startedAt: new Date(start - 2 * minute).toISOString(),
      endedAt: new Date(start - minute).toISOString(),
    };
    const onOpen = vi.fn();
    renderPane(stopwatch, { sessions: [completed, shortCompleted], onOpen });

    const title = t('views.focus.freeFocus');
    const block = screen.getByTitle(`${title} · ${formatDuration(completed.actualSeconds)}`);
    const shortBlock = screen.getByTitle(`${title} · ${formatDuration(shortCompleted.actualSeconds)}`);

    expect(block.textContent).toContain(title);
    expect(height(block)).toBeCloseTo(25 * hourHeight / 60);
    expect(block.classList.contains('rounded-[4px]')).toBe(true);
    expect(height(shortBlock)).toBeLessThan(16);
    expect(shortBlock.textContent).toBe('');
    fireEvent.click(block);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(completed);
  });
});
