import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FocusLivePane } from './FocusLivePane';
import type { FocusSession } from '../../types/domain';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe('FocusLivePane timeline rendering', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  const mockSession: Partial<FocusSession> = {
    id: 'session-1',
    userId: 'user-1',
    taskId: null,
    mode: 'pomodoro',
    status: 'running',
    plannedMinutes: 25,
    actualSeconds: 300,
    note: null,
    startedAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    endedAt: null,
  };

  const completedSession: Partial<FocusSession> = {
    id: 'session-2',
    userId: 'user-1',
    taskId: null,
    mode: 'pomodoro',
    status: 'completed',
    plannedMinutes: 25,
    actualSeconds: 1500,
    note: null,
    startedAt: new Date(Date.now() - 40 * 60 * 1000).toISOString(),
    endedAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
  };

  it('should enforce minimum height on live block to prevent text overflow', async () => {
    await act(async () => {
      root.render(
        <FocusLivePane
          session={mockSession as FocusSession}
          now={Date.now()}
          tasks={[]}
          sessions={[mockSession as FocusSession]}
          habits={[]}
          habitLinks={{}}
          note=""
          onNoteChange={() => {}}
          onOpen={() => {}}
        />
      );
    });

    const liveBlock = container.querySelector('[data-testid="live-block"]') as HTMLElement;
    expect(liveBlock).toBeTruthy();

    // Check that the block has min-height styling
    expect(liveBlock.style.minHeight).toBeTruthy();

    // Check for overflow-hidden to prevent text spillage
    expect(liveBlock.className).toContain('overflow-hidden');
  });

  it('should render completed focus sessions on the timeline', async () => {
    await act(async () => {
      root.render(
        <FocusLivePane
          session={mockSession as FocusSession}
          now={Date.now()}
          tasks={[]}
          sessions={[mockSession as FocusSession, completedSession as FocusSession]}
          habits={[]}
          habitLinks={{}}
          note=""
          onNoteChange={() => {}}
          onOpen={() => {}}
        />
      );
    });

    // Should have both the active live block and the completed session block
    const allBlocks = container.querySelectorAll('.rounded-lg');
    const hasCompletedBlock = Array.from(allBlocks).some(block =>
      block.textContent?.includes('自由专注') || block.className.includes('cursor-pointer')
    );
    expect(hasCompletedBlock).toBe(true);
  });

  it('should not drift paused session blocks forward', async () => {
    let now = new Date(2026, 11, 7, 14, 20, 0).getTime();
    const pausedSession = {
      ...mockSession,
      startedAt: new Date(now - 10 * 60 * 1000).toISOString(),
      status: 'paused' as const,
      actualSeconds: 600,
    };

    await act(async () => {
      root.render(
        <FocusLivePane
          session={pausedSession as FocusSession}
          now={now}
          tasks={[]}
          sessions={[pausedSession as FocusSession]}
          habits={[]}
          habitLinks={{}}
          note=""
          onNoteChange={() => {}}
          onOpen={() => {}}
        />
      );
    });

    const liveBlock1 = container.querySelector('[data-testid="live-block"]') as HTMLElement;
    const initialTop = liveBlock1.style.top;

    // Advance time by 5 minutes
    now += 5 * 60 * 1000;

    await act(async () => {
      root.render(
        <FocusLivePane
          session={pausedSession as FocusSession}
          now={now}
          tasks={[]}
          sessions={[pausedSession as FocusSession]}
          habits={[]}
          habitLinks={{}}
          note=""
          onNoteChange={() => {}}
          onOpen={() => {}}
        />
      );
    });

    const liveBlock2 = container.querySelector('[data-testid="live-block"]') as HTMLElement;
    // Paused block should stay at the same position (may differ slightly due to rounding, but should not drift significantly)
    expect(liveBlock2.style.top).toBe(initialTop);
  });

  it('should show text properly centered in timeline blocks with flex items-center', async () => {
    await act(async () => {
      root.render(
        <FocusLivePane
          session={mockSession as FocusSession}
          now={Date.now()}
          tasks={[]}
          sessions={[mockSession as FocusSession]}
          habits={[]}
          habitLinks={{}}
          note=""
          onNoteChange={() => {}}
          onOpen={() => {}}
        />
      );
    });

    const liveBlock = container.querySelector('[data-testid="live-block"]') as HTMLElement;
    expect(liveBlock.className).toContain('flex');
    expect(liveBlock.className).toContain('items-center');
  });
});
