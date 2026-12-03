import { describe, expect, it } from 'vitest';
import { lunarYearMonth } from './calendarData';

describe('week/month lunar header', () => {
  it('shows lunar year + month instead of a single lunar day', () => {
    expect(lunarYearMonth(new Date(2026, 11, 2))).toBe('丙午年十月');
    expect(lunarYearMonth(new Date(2026, 11, 3))).toBe('丙午年十月');
  });

  it('uses traditional names for the first, eleventh and twelfth months', () => {
    expect(lunarYearMonth(new Date(2026, 1, 20))).toBe('丙午年正月');
    expect(lunarYearMonth(new Date(2026, 11, 25))).toBe('丙午年冬月');
  });

  it('shows the lunar month and year in English in the English locale', () => {
    expect(lunarYearMonth(new Date(2026, 11, 3), 'en-US')).toMatch(/^Tenth Month 2026/);
  });
});
