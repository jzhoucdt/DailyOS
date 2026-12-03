import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { DemoShell } from './DemoShell';
import { resetDemoWorkspace, switchDemoLanguage } from './demoWorkspace';

vi.mock('../App', () => ({ default: () => <main>Workspace</main> }));
vi.mock('../theme/ThemeProvider', () => ({ ThemeProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../storage/syncEngine', () => ({ syncEngine: { start: vi.fn(), stop: vi.fn() } }));
vi.mock('./demoWorkspace', () => ({
  prepareDemoWorkspace: vi.fn(),
  resetDemoWorkspace: vi.fn(),
  switchDemoLanguage: vi.fn(),
}));

describe('DemoShell', () => {
  const desktopViewport = new EventTarget();

  beforeEach(() => {
    useI18nStore.setState({ locale: 'en-US' });
    window.history.replaceState(null, '', '/demo/?theme=dark#/calendar');
    vi.stubGlobal('matchMedia', vi.fn(() => desktopViewport));
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('swaps the workspace for an iframe and keeps the banner mounted', () => {
    render(<DemoShell />);
    const firstWorkspace = screen.getByRole('main');
    const toggle = screen.getByRole('button', { name: 'Mobile' });
    expect(toggle.classList.contains('hidden')).toBe(true);
    expect(toggle.classList.contains('md:inline-flex')).toBe(true);

    fireEvent.click(toggle);
    const frame = screen.getByTitle('Mobile preview') as HTMLIFrameElement;
    expect(frame.src).toBe(`${window.location.origin}/demo/?theme=dark&demoFrame=mobile#/calendar`);
    expect(screen.queryByRole('main')).toBeNull();
    expect(screen.getByRole('button', { name: 'Desktop' })).toBe(toggle);

    fireEvent.click(toggle);
    expect(screen.queryByTitle('Mobile preview')).toBeNull();
    expect(screen.getByRole('main')).not.toBe(firstWorkspace);
  });

  it('exits preview when the viewport becomes narrower than 768px', () => {
    render(<DemoShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Mobile' }));

    act(() => desktopViewport.dispatchEvent(Object.assign(new Event('change'), { matches: false })));

    expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 768px)');
    expect(screen.queryByTitle('Mobile preview')).toBeNull();
    expect(screen.getByRole('main')).toBeDefined();
  });

  it('remounts the iframe after reset and language changes', async () => {
    vi.mocked(resetDemoWorkspace).mockImplementation(async (_locale, reload) => { await reload?.(); });
    vi.mocked(switchDemoLanguage).mockImplementation(async (locale) => { useI18nStore.setState({ locale }); });
    render(<DemoShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Mobile' }));
    const firstFrame = screen.getByTitle('Mobile preview');

    fireEvent.click(screen.getByRole('button', { name: 'Reset Demo' }));
    expect(screen.queryByTitle('Mobile preview')).toBeNull();
    const resetFrame = await screen.findByTitle('Mobile preview');
    expect(resetFrame).not.toBe(firstFrame);
    expect(resetDemoWorkspace).toHaveBeenCalledWith('en-US', expect.any(Function));

    fireEvent.click(screen.getByRole('button', { name: '切换至中文' }));
    const translatedFrame = await screen.findByTitle('手机预览');
    expect(translatedFrame).not.toBe(resetFrame);
    expect(switchDemoLanguage).toHaveBeenCalledWith('zh-CN', expect.any(Function));
    await waitFor(() => expect(screen.getByRole('button', { name: '桌面视图' })).toHaveProperty('disabled', false));
  });
});
