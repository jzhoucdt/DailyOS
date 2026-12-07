import { beforeEach, describe, expect, it, vi } from 'vitest';
import { playBreakEndChime, playCompletionChime, resetAudioContextForTest } from './focusAudio';

describe('focusAudio', () => {
  let mockAudioContext: {
    currentTime: number;
    destination: object;
    createOscillator: ReturnType<typeof vi.fn>;
    createGain: ReturnType<typeof vi.fn>;
  };

  let mockOscillator: {
    frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
    type: string;
    connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  };

  let mockGain: {
    gain: {
      setValueAtTime: ReturnType<typeof vi.fn>;
      linearRampToValueAtTime: ReturnType<typeof vi.fn>;
      exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    resetAudioContextForTest();
    mockOscillator = {
      frequency: { setValueAtTime: vi.fn() },
      type: 'sine',
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };

    mockGain = {
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    };

    mockAudioContext = {
      currentTime: 0,
      destination: {},
      createOscillator: vi.fn(() => mockOscillator),
      createGain: vi.fn(() => mockGain),
    };

    // @ts-expect-error - Mocking AudioContext
    globalThis.AudioContext = vi.fn(function () {
      return mockAudioContext;
    });
  });

  describe('playCompletionChime', () => {
    it('should play a two-tone chime when AudioContext is available', () => {
      playCompletionChime();

      expect(mockAudioContext.createOscillator).toHaveBeenCalledTimes(2);
      expect(mockAudioContext.createGain).toHaveBeenCalledTimes(1);
      expect(mockOscillator.connect).toHaveBeenCalledWith(mockGain);
      expect(mockGain.connect).toHaveBeenCalledWith(mockAudioContext.destination);
      expect(mockOscillator.start).toHaveBeenCalled();
      expect(mockOscillator.stop).toHaveBeenCalled();
    });

    it('should gracefully no-op when AudioContext is unavailable', () => {
      // @ts-expect-error - Removing AudioContext
      delete globalThis.AudioContext;
      // @ts-expect-error - Removing webkitAudioContext
      delete globalThis.webkitAudioContext;

      expect(() => playCompletionChime()).not.toThrow();
    });

    it('should gracefully handle AudioContext creation errors', () => {
      globalThis.AudioContext = vi.fn(function () {
        throw new Error('AudioContext creation failed');
      }) as unknown as typeof AudioContext;

      expect(() => playCompletionChime()).not.toThrow();
    });
  });

  describe('playBreakEndChime', () => {
    it('should play a single-tone chime when AudioContext is available', () => {
      playBreakEndChime();

      expect(mockAudioContext.createOscillator).toHaveBeenCalledTimes(1);
      expect(mockAudioContext.createGain).toHaveBeenCalledTimes(1);
      expect(mockOscillator.connect).toHaveBeenCalledWith(mockGain);
      expect(mockGain.connect).toHaveBeenCalledWith(mockAudioContext.destination);
      expect(mockOscillator.start).toHaveBeenCalled();
      expect(mockOscillator.stop).toHaveBeenCalled();
    });

    it('should gracefully no-op when AudioContext is unavailable', () => {
      // @ts-expect-error - Removing AudioContext
      delete globalThis.AudioContext;
      // @ts-expect-error - Removing webkitAudioContext
      delete globalThis.webkitAudioContext;

      expect(() => playBreakEndChime()).not.toThrow();
    });
  });
});
