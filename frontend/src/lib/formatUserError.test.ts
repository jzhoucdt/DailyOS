import { describe, expect, it } from 'vitest';
import { formatUserError } from './formatUserError';

describe('formatUserError', () => {
  it('never leaks HTML error pages', () => {
    expect(formatUserError(502, '<html><body>Bad Gateway</body></html>')).toBe('The service is temporarily unavailable. Try again shortly. (502)');
    expect(formatUserError(500, '<!DOCTYPE html><html></html>')).toContain('The service is temporarily unavailable.');
    expect(formatUserError(undefined, '  <div>oops</div>')).toContain('The service is temporarily unavailable.');
    expect(formatUserError(503, 'plain text')).toContain('The service is temporarily unavailable.');
  });

  it('maps auth and rate limit statuses', () => {
    expect(formatUserError(401, '')).toBe('Your session has expired. Sign in again.');
    expect(formatUserError(429, '{"detail":"slow"}')).toBe('Too many requests. Try again in a moment.');
  });

  it('uses a short JSON detail or message and caps the length', () => {
    expect(formatUserError(400, '{"detail":"手机号格式错误"}')).toBe('手机号格式错误');
    expect(formatUserError(400, { message: '验证码已过期' })).toBe('验证码已过期');
    expect(formatUserError(400, 'x'.repeat(300)).length).toBeLessThanOrEqual(120);
    expect(formatUserError(undefined, '')).toBe('Check your connection and try again.');
  });
});
