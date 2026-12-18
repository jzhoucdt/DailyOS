import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectUpdatePlatform, openDownloadUrl, openUpdateDownload, type ReleaseInfo } from './appUpdater';

const githubAsset = 'https://github.com/jzhoucdt/DailyOS/releases/download/v1.0.0/DailyOS-setup.exe';
const release = (download_url: string): ReleaseInfo => ({
  platform: 'windows', version: '1.0.0', notes: '', published_at: '', download_url,
});

describe('release links', () => {
  const invoke = vi.fn<() => Promise<void>>();
  const open = vi.fn();

  beforeEach(() => {
    invoke.mockReset().mockResolvedValue(undefined);
    open.mockReset();
    vi.stubGlobal('open', open);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    githubAsset,
    'https://github.com/jzhoucdt/DailyOS/releases/tag/v1.0.0',
    'https://objects.githubusercontent.com/release/DailyOS-setup.exe?token=public',
    'https://release-assets.githubusercontent.com/release/DailyOS-setup.exe?token=public',
  ])('asks only the trusted browser-opening command to open %s on desktop', async (url) => {
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    expect(detectUpdatePlatform()).toBe('windows');

    await expect(openUpdateDownload(release(url))).resolves.toMatchObject({ ok: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith('open_trusted_release_url', { url });
    expect(invoke).not.toHaveBeenCalledWith('download_and_run_installer', expect.anything());
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    'https://untrusted.example/setup.exe',
    'https://github.com.untrusted.example/jzhoucdt/DailyOS/releases',
    'https://github.com/other/DailyOS/releases',
    'https://github.com/jzhoucdt/DailyOS/releases-unrelated/setup.exe',
    'https://github.com/jzhoucdt/DailyOS/releases%2fdownload/setup.exe',
    'http://github.com/jzhoucdt/DailyOS/releases',
    'file:///tmp/DailyOS-setup.exe',
    'javascript:void(0)',
    'https://user:password@github.com/jzhoucdt/DailyOS/releases',
    'https://@github.com/jzhoucdt/DailyOS/releases',
    'https://github.com:444/jzhoucdt/DailyOS/releases',
    'https://github.com/jzhoucdt/DailyOS/releases?redirect=elsewhere',
  ])('rejects %s before invoking IPC or opening a browser', async (url) => {
    await expect(openDownloadUrl(url)).resolves.toBe(false);
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    await expect(openUpdateDownload(release(url))).resolves.toMatchObject({ ok: false });
    expect(invoke).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    'https://github.com:/jzhoucdt/DailyOS/releases',
    'https://%67ithub.com/jzhoucdt/DailyOS/releases',
    'https://github.com\\jzhoucdt\\DailyOS\\releases',
  ])('rejects ambiguous authority or path forms that Rust cannot open: %s', async (url) => {
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    await expect(openDownloadUrl(url)).resolves.toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('uses the browser for a trusted web download', async () => {
    await expect(openDownloadUrl(githubAsset)).resolves.toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(githubAsset, '_blank', 'noopener,noreferrer');
  });

  it('reports desktop failure without opening a second path', async () => {
    invoke.mockRejectedValue(new Error('Cannot open release URL'));
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });

    await expect(openUpdateDownload(release(githubAsset))).resolves.toMatchObject({ ok: false });
    expect(open).not.toHaveBeenCalled();
  });
});
