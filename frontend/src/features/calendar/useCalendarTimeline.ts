import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { dateAtMinute, type CalendarBlock } from './calendarData';
import {
  clamp, clockTime, computeFitHourHeight, dayMinutes, findEmptyFolds, FIT_MIN_NORMAL_HOUR, foldBarHeight, minuteAtY, pinchHeight, timelineBands, yAtMinute,
  type TimeRange, type ZoomTier,
} from './timeline';
import { useTimelineInteraction, type Point } from './useTimelineInteraction';
import { createWheelPageState, wheelPageStep } from './wheelPaging';
import { getCalendarWheelDirection } from './wheelDirection';
import { describeError, upsertEntity } from '../../runtime';
import { timezone } from '../tasks/taskData';
import type { DateTimeRangeValue } from '../../components/DateTimeRangeSheet';

export const MIN_HOUR_HEIGHT = 30;
export const MAX_HOUR_HEIGHT = 144;
export const DEFAULT_HOUR_HEIGHT_DESKTOP = 58;
export const DEFAULT_HOUR_HEIGHT_MOBILE = 46;
export const MIN_FIT_HOUR_HEIGHT = FIT_MIN_NORMAL_HOUR;
const FOLD_ANIM_MS = 220;

const foldKey = ({ start, end }: TimeRange) => `${start}:${end}`;
const tierForHeight = (height: number): ZoomTier => height >= 105 ? 2 : height < 42 ? 0 : 1;

interface Props {
  enabled: boolean;
  isMobile: boolean;
  days: { dayIndex: number; dateObj: Date; dateStr: string; isToday: boolean }[];
  byDay: Map<number, CalendarBlock[]>;
  now: Date;
  onCreateTask: (value: DateTimeRangeValue) => void;
  onOpenTask: (id: string) => void;
  onPage: (direction: -1 | 1) => void;
  onError: (message: string) => void;
  onSwipeMove?: (dx: number) => void;
  onSwipeRelease?: (paged: boolean) => void;
}

export function useCalendarTimeline({ enabled, isMobile, days, byDay, now, onCreateTask, onOpenTask, onPage, onError, onSwipeMove, onSwipeRelease }: Props) {
  const defaultHeight = isMobile ? DEFAULT_HOUR_HEIGHT_MOBILE : DEFAULT_HOUR_HEIGHT_DESKTOP;
  const [userHeight, setUserHeight] = useState(defaultHeight);
  const [containerHeight, setContainerHeight] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [animExpansion, setAnimExpansion] = useState<Record<string, number>>({});
  const animValues = useRef<Record<string, number>>({});
  const animRaf = useRef<number | null>(null);
  const zoomAnchor = useRef<{ minute: number; clientY: number } | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const columnsContainerRef = useRef<HTMLDivElement>(null);
  const wheelPage = useRef(createWheelPageState());
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  const tasks = useMemo(() => days.map((day) => (byDay.get(day.dayIndex) ?? []).filter((block) => !block.allDay)), [days, byDay]);
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const currentHour = days.some((day) => day.isToday) ? Math.floor(nowMinute / 60) * 60 : null;
  const folds = useMemo(() => findEmptyFolds(tasks.flatMap((blocks) => blocks.map((block) => block.range)), currentHour), [tasks, currentHour]);
  const hiddenHours = folds.reduce((sum, fold) => expanded.has(foldKey(fold)) ? sum : sum + (fold.end - fold.start) / 60, 0);
  const visibleHoursCount = 24 - hiddenHours;
  const fitTarget = computeFitHourHeight(containerHeight, visibleHoursCount, folds.length, foldBarHeight, MAX_HOUR_HEIGHT);
  const fitHourHeight = Math.max(defaultHeight, fitTarget);
  const [fitMode, setFitMode] = useState(false);
  const fitActive = fitMode && containerHeight > 0;
  const hourHeight = fitActive ? fitTarget : Math.round(fitHourHeight * userHeight / defaultHeight);
  const zoom = fitActive ? Math.round(hourHeight / fitHourHeight * defaultHeight) : userHeight;
  const tier = tierForHeight(hourHeight);
  const bands = useMemo(() => timelineBands(hourHeight, folds.map((fold) => {
    const key = foldKey(fold);
    return { ...fold, expansion: animExpansion[key] ?? (expanded.has(key) ? 1 : 0) };
  })), [hourHeight, folds, expanded, animExpansion]);
  const yFor = (minute: number) => yAtMinute(bands, minute);
  const height = bands[bands.length - 1]!.top + bands[bands.length - 1]!.height;
  const hours = bands.flatMap((band) => {
    if (band.folded) return [];
    const count = (band.end - band.start) / 60;
    const inset = count > 1 ? foldBarHeight : 0;
    const step = count > 1 ? (band.height - inset) / count : hourHeight;
    return Array.from({ length: count }, (_, index) => ({
      minute: band.start + index * 60,
      top: band.top + inset + index * step,
    }));
  });
  const foldBands = bands.filter((band) => band.end > band.start && folds.some((fold) => fold.start === band.start && fold.end === band.end));
  const firstDay = days[0]?.dayIndex;
  const lastDay = days.at(-1)?.dayIndex;

  useEffect(() => setUserHeight(defaultHeight), [defaultHeight]);
  useEffect(() => {
    const viewport = timelineScrollRef.current;
    if (!enabled || !viewport) return;
    const measure = () => setContainerHeight(viewport.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [enabled]);
  useLayoutEffect(() => {
    if (animRaf.current !== null) {
      cancelAnimationFrame(animRaf.current);
      animRaf.current = null;
    }
    animValues.current = {};
    setAnimExpansion((current) => Object.keys(current).length ? {} : current);
    setExpanded(new Set());
    if (timelineScrollRef.current) timelineScrollRef.current.scrollTop = 0;
  }, [firstDay, lastDay, enabled]);
  useLayoutEffect(() => {
    if (animRaf.current !== null) {
      cancelAnimationFrame(animRaf.current);
      animRaf.current = null;
    }
    const target: Record<string, number> = {};
    for (const fold of folds) target[foldKey(fold)] = expanded.has(foldKey(fold)) ? 1 : 0;
    const from: Record<string, number> = {};
    for (const key of Object.keys(target)) from[key] = animValues.current[key] ?? target[key]!;
    const settle = () => {
      animValues.current = target;
      setAnimExpansion((current) => Object.keys(current).length ? {} : current);
    };
    const reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const moving = Object.keys(target).some((key) => from[key] !== target[key]);
    if (!moving || reduceMotion || typeof requestAnimationFrame !== 'function') {
      settle();
      return;
    }
    animValues.current = from;
    setAnimExpansion(from);
    const startedAt = performance.now();
    const step = (time: number) => {
      const progress = Math.min(1, Math.max(0, (time - startedAt) / FOLD_ANIM_MS));
      if (progress >= 1) {
        animRaf.current = null;
        settle();
        return;
      }
      const eased = 1 - (1 - progress) ** 3;
      const next: Record<string, number> = {};
      for (const key of Object.keys(target)) next[key] = from[key]! + (target[key]! - from[key]!) * eased;
      animValues.current = next;
      setAnimExpansion(next);
      animRaf.current = requestAnimationFrame(step);
    };
    animRaf.current = requestAnimationFrame(step);
  }, [expanded, folds]);
  useEffect(() => () => {
    if (animRaf.current !== null) cancelAnimationFrame(animRaf.current);
    animRaf.current = null;
  }, []);

  function setZoom(value: number | ((current: number) => number)) {
    const next = typeof value === 'function' ? value(zoom) : value;
    setFitMode(false);
    setUserHeight(clamp(next, MIN_HOUR_HEIGHT, MAX_HOUR_HEIGHT));
  }

  function toggleFit() {
    setFitMode((current) => !current);
    if (timelineScrollRef.current) timelineScrollRef.current.scrollTop = 0;
  }

  useLayoutEffect(() => {
    if (fitActive && timelineScrollRef.current) timelineScrollRef.current.scrollTop = 0;
  }, [fitActive, hourHeight]);

  function setFold(fold: TimeRange, expand?: boolean) {
    const key = foldKey(fold);
    setExpanded((current) => {
      const next = new Set(current);
      if (expand ?? !current.has(key)) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function locate(point: Point) {
    const columns = columnsContainerRef.current?.getBoundingClientRect();
    const viewport = timelineScrollRef.current?.getBoundingClientRect();
    if (!columns || !viewport) return { day: -1, minute: 0 };
    const y = point.y - columns.top;
    const minute = minuteAtY(bands, y);
    if (point.x < columns.left || point.x >= columns.right || point.y < viewport.top || point.y >= viewport.bottom || y < 0 || y >= height) {
      return { day: -1, minute };
    }
    const day = Math.floor((point.x - columns.left) / columns.width * days.length);
    const band = bands.find((item) => y >= item.top && y < item.top + item.height);
    return { day, minute, fold: band?.folded ? band : undefined };
  }

  function zoomAt(clientY: number, nextHeight: number, minute: number) {
    const clamped = clamp(nextHeight, MIN_HOUR_HEIGHT, MAX_HOUR_HEIGHT);
    if (clamped === zoom) return;
    zoomAnchor.current = { minute, clientY };
    setFitMode(false);
    setUserHeight(clamped);
  }

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const grid = columnsContainerRef.current;
    const viewport = timelineScrollRef.current;
    if (!anchor || !grid || !viewport) return;
    viewport.scrollTop += grid.getBoundingClientRect().top + yAtMinute(bands, anchor.minute) - anchor.clientY;
    zoomAnchor.current = null;
  }, [bands]);

  useEffect(() => {
    const viewport = timelineScrollRef.current;
    if (!enabled || !viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        // Horizontal (tilt / side-scroll) wheel pages the calendar; vertical wheel stays native.
        const result = wheelPageStep(wheelPage.current, event, performance.now(), getCalendarWheelDirection());
        if (result.handled) event.preventDefault();
        if (result.page) onPageRef.current(result.page);
        return;
      }
      event.preventDefault();
      const top = columnsContainerRef.current?.getBoundingClientRect().top ?? 0;
      const minute = minuteAtY(bands, event.clientY - top);
      const nextHeight = clamp(zoom + (event.deltaY < 0 ? 10 : -10), MIN_HOUR_HEIGHT, MAX_HOUR_HEIGHT);
      if (nextHeight === zoom) return;
      zoomAnchor.current = { minute, clientY: event.clientY };
      setFitMode(false);
      setUserHeight(nextHeight);
    };
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, [enabled, bands, zoom]);

  const interaction = useTimelineInteraction({
    viewport: timelineScrollRef, tier, zoomHeight: zoom, tasks, locate,
    slotBounds: (range) => {
      const column = columnsContainerRef.current?.children[range.day];
      if (!column) return;
      const rect = column.getBoundingClientRect();
      const gutter = isMobile ? 1 : 2;
      return { x: rect.left + gutter, y: rect.top + yFor(range.start) + 1, width: rect.width - gutter * 2, height: Math.max(24, yFor(range.end) - yFor(range.start) - 2) };
    },
    expand: (fold) => setFold(fold, true),
    onPinch: ({ clientY, ratio, startHeight, minute }) => zoomAt(clientY, pinchHeight(startHeight, ratio, MIN_HOUR_HEIGHT, MAX_HOUR_HEIGHT), minute),
    onCreate: (range) => {
      const date = days[range.day];
      if (!date) return;
      const endColumn = days[range.endDay ?? range.day] ?? date;
      let endDate = endColumn.dayIndex !== date.dayIndex ? endColumn.dateStr : undefined;
      let endTime = clockTime(range.end);
      if (range.end === 1440) {
        const nextDay = new Date(endColumn.dateObj);
        nextDay.setDate(nextDay.getDate() + 1);
        endDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(nextDay);
        endTime = '00:00';
      }
      onCreateTask({ date: date.dateStr, startTime: clockTime(range.start), endTime, endDate, reminderOffsets: [], rrule: null });
    },
    onMove: (task, range, origin) => {
      const day = days[range.day];
      if (!day) return;
      if (task.startAt && task.endAt && range.end - range.start === origin.end - origin.start) {
        const delta = ((range.day - origin.day) * dayMinutes + range.start - origin.start) * 60_000;
        const shifted = (iso: string) => new Date(Date.parse(iso) + delta).toISOString();
        const movedStart = shifted(task.startAt);
        void upsertEntity('task', task.id, {
          startAt: movedStart, endAt: shifted(task.endAt), isAllDay: false, timezone,
          ...(task.dueAt === task.startAt ? { dueAt: movedStart } : {}),
        }).catch((error) => onError(describeError(error)));
        return;
      }
      const startAt = dateAtMinute(day.dateObj, range.start);
      const originalDuration = task.startAt && task.endAt ? (Date.parse(task.endAt) - Date.parse(task.startAt)) / 60_000 : 0;
      const duration = range.end - range.start;
      const endAt = dateAtMinute(day.dateObj, range.end + (duration === origin.end - origin.start ? Math.max(0, originalDuration - duration) : 0));
      void upsertEntity('task', task.id, {
        startAt, endAt, isAllDay: false, timezone,
        ...(!task.startAt || task.dueAt === task.startAt ? { dueAt: startAt } : {}),
      }).catch((error) => onError(describeError(error)));
    },
    onOpenTask,
    onPage: (direction) => onPage(direction < 0 ? -1 : 1),
    onSwipeMove,
    onSwipeRelease,
  });

  const flight = interaction.flight;
  const finishFlight = interaction.finishFlight;
  useEffect(() => {
    if (!flight || flight.phase === 'drag') return;
    const timer = window.setTimeout(() => finishFlight(flight.id), 550);
    return () => window.clearTimeout(timer);
  }, [flight, finishFlight]);

  return { ...interaction, timelineScrollRef, columnsContainerRef, hourHeight, zoomHeight: zoom, setHourHeight: setZoom, fitMode: fitActive, toggleFit, defaultHeight, tier, tasks, hours, height, folds: foldBands, setFold, yFor, nowMinute };
}
