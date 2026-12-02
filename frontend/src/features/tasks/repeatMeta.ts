const WEEKDAY_NAMES: Record<string, string> = { MO: '一', TU: '二', WE: '三', TH: '四', FR: '五', SA: '六', SU: '日' };

/** Friendly Chinese summary for a task's `rrule_json`, used by the repeat picker and any badge that shows a repeat rule. */
export function describeRepeat(rule: Record<string, unknown> | null | undefined): string {
  if (!rule) return '不重复';
  const freq = typeof rule.freq === 'string' ? rule.freq : '';
  const lunar = rule.calendar === 'lunar' || rule.lunar === true;
  const interval = typeof rule.interval === 'number' && rule.interval > 1 ? rule.interval : 1;
  if (freq === 'ebbinghaus') return '艾宾浩斯记忆曲线';
  if (freq === 'workday') return '法定工作日';
  if (freq === 'holiday') return '法定节假日';
  if (freq === 'monthly' && lunar) return '农历每月';
  if (freq === 'yearly' && lunar) return '农历每年';
  if (freq === 'daily') return interval > 1 ? `每 ${interval} 天` : '每天';
  if (freq === 'weekly') {
    const days = Array.isArray(rule.byday) ? rule.byday.map((day) => WEEKDAY_NAMES[String(day)]).filter(Boolean) : [];
    if (days.length === 1 && interval === 1) return `每周${days[0]}`;
    return interval > 1 ? `每 ${interval} 周` : '每周';
  }
  if (freq === 'monthly') return interval > 1 ? `每 ${interval} 个月` : '每月';
  if (freq === 'yearly') return interval > 1 ? `每 ${interval} 年` : '每年';
  return '自定义';
}
