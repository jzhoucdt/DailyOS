import { describe, expect, it } from 'vitest';
import { formatUserError } from './formatUserError';

describe('formatUserError', () => {
  it('never leaks HTML error pages', () => {
    expect(formatUserError(502, '<html><body>Bad Gateway</body></html>')).toBe('服务正在重启或网络波动，请稍后重试 (502)');
    expect(formatUserError(500, '<!DOCTYPE html><html></html>')).toContain('服务正在重启或网络波动');
    expect(formatUserError(undefined, '  <div>oops</div>')).toContain('服务正在重启或网络波动');
    expect(formatUserError(503, 'plain text')).toContain('服务正在重启或网络波动');
  });

  it('maps auth and rate limit statuses', () => {
    expect(formatUserError(401, '')).toBe('登录状态已过期，请重新登录');
    expect(formatUserError(429, '{"detail":"slow"}')).toBe('操作过于频繁，请稍后再试');
  });

  it('uses a short JSON detail or message and caps the length', () => {
    expect(formatUserError(400, '{"detail":"手机号格式错误"}')).toBe('手机号格式错误');
    expect(formatUserError(400, { message: '验证码已过期' })).toBe('验证码已过期');
    expect(formatUserError(400, 'x'.repeat(300)).length).toBeLessThanOrEqual(120);
    expect(formatUserError(undefined, '')).toBe('请求失败，请检查网络后重试');
  });
});
