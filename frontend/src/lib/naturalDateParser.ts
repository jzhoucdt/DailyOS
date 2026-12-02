import type { JsonObject } from '../types/domain';

export interface ParsedQuickAdd {
  /** Title with the recognised date / repeat tokens stripped. */
  title: string;
  date: string | null;
  startTime: string | null;
  rrule: JsonObject | null;
  /** Human friendly summary shown in the preview chip, e.g. `每周一 · 重复`. */
  label: string;
}

const pad = (value: number) => String(value).padStart(2, '0');
const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (base: Date, days: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
const WEEK_CHARS = '一二三四五六日天';
const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const RELATIVE: Record<string, number> = { 今天: 0, 明天: 1, 后天: 2 };

/**
 * Recognises common Chinese scheduling phrases at any position of a quick-add title:
 * 今天 / 明天 / 后天, 每天, 每周一..每周日, 每月, 艾宾浩斯, 法定工作日, 法定节假日, plus an optional HH:MM.
 * Returns null when nothing is recognised or when nothing would be left for the title.
 */
export function parseNaturalInput(input: string, now: Date = new Date()): ParsedQuickAdd | null {
  let rest = input;
  const labels: string[] = [];
  let date: string | null = null;
  let startTime: string | null = null;
  let rrule: JsonObject | null = null;

  const take = (pattern: RegExp): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (!match) return null;
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
    return match;
  };

  const weekly = take(/每(?:周|星期)([一二三四五六日天])/);
  if (weekly) {
    const raw = WEEK_CHARS.indexOf(weekly[1]!);
    const weekday = raw === 7 ? 6 : raw;
    const todayIndex = (now.getDay() + 6) % 7;
    date = dateKey(addDays(now, (weekday - todayIndex + 7) % 7));
    rrule = { freq: 'weekly', interval: 1, byday: [BYDAY[weekday]!] };
    labels.push(`每周${weekly[1] === '天' ? '日' : weekly[1]}`);
  } else if (take(/艾宾浩斯/)) {
    rrule = { freq: 'ebbinghaus', ebbinghaus_step: 0 };
    labels.push('艾宾浩斯');
  } else if (take(/法定工作日/)) {
    rrule = { freq: 'workday' };
    labels.push('法定工作日');
  } else if (take(/法定节假日/)) {
    rrule = { freq: 'holiday' };
    labels.push('法定节假日');
  } else if (take(/每天/)) {
    rrule = { freq: 'daily', interval: 1 };
    labels.push('每天');
  } else if (take(/每月/)) {
    rrule = { freq: 'monthly', interval: 1 };
    labels.push('每月');
  }

  const relative = take(/今天|明天|后天/);
  if (relative) {
    date = dateKey(addDays(now, RELATIVE[relative[0]] ?? 0));
    labels.unshift(relative[0]);
  }

  const clock = /(\d{1,2})[:：](\d{2})/.exec(rest);
  if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) {
    take(/(\d{1,2})[:：](\d{2})/);
    startTime = `${pad(Number(clock[1]))}:${clock[2]}`;
    labels.push(startTime);
  }

  if (!labels.length) return null;
  const title = rest.replace(/\s+/g, ' ').trim();
  if (!title) return null;
  if ((rrule || startTime) && !date) date = dateKey(now);
  return { title, date, startTime, rrule, label: `${labels.join(' ')}${rrule ? ' · 重复' : ''}` };
}
