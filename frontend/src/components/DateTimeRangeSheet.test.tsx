import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { DateTimeRangeSheet } from './DateTimeRangeSheet';

afterEach(cleanup);

function renderSheet() {
  const onDismiss = vi.fn();
  const value = { date: '2026-12-18', startTime: '', endTime: '', reminderOffsets: [], rrule: null };
  const sheet = (open: boolean) => <DateTimeRangeSheet open={open} value={value} onChange={vi.fn()} onDismiss={onDismiss} />;
  const { rerender } = render(sheet(true));
  const backdrop = () => screen.getByRole('button', { name: t('tasks.closeDatePicker') });
  return { backdrop, onDismiss, setOpen: (open: boolean) => rerender(sheet(open)) };
}

describe('DateTimeRangeSheet backdrop', () => {
  it('ignores isolated clicks and dismisses only once per backdrop press', () => {
    const { backdrop, onDismiss } = renderSheet();
    const target = backdrop();
    fireEvent.click(target);
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.pointerDown(target);
    fireEvent.click(target);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(target);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('discards a cancelled press', () => {
    const { backdrop, onDismiss } = renderSheet();
    const target = backdrop();
    fireEvent.pointerDown(target);
    fireEvent.pointerCancel(target);
    fireEvent.click(target);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('discards a press when the sheet closes and reopens', () => {
    const { backdrop, onDismiss, setOpen } = renderSheet();
    fireEvent.pointerDown(backdrop());
    setOpen(false);
    setOpen(true);
    fireEvent.click(backdrop());
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('allows Escape and the close button without a backdrop press', () => {
    const { onDismiss } = renderSheet();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: t('tasks.close') }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });
});
