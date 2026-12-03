import { t } from '../i18n';
export const MAX_ERROR_LENGTH = 120;

const htmlStart = /^\s*</;
const htmlTags = /<!doctype|<html|<head|<body/i;

export function clampUserError(text: string, max = MAX_ERROR_LENGTH): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function looksLikeHtml(text: string): boolean {
  return htmlStart.test(text) || htmlTags.test(text);
}

function extractDetail(raw: unknown): string | undefined {
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text.startsWith('{')) return text || undefined;
    try { value = JSON.parse(text); } catch { return text; }
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const detail = record.detail ?? record.message;
    if (typeof detail === 'string' && detail.trim()) return detail.trim();
  }
  return undefined;
}

/** Turns an HTTP status and raw response body into a short, safe, user-facing message. */
export function formatUserError(status: number | undefined, rawText: unknown): string {
  const suffix = status ? ` (${status})` : '';
  const text = typeof rawText === 'string' ? rawText : '';
  if (status === 502 || status === 503 || status === 504 || looksLikeHtml(text)) return `${t('error.serviceDown')}${suffix}`;
  const detail = extractDetail(rawText);
  const usable = detail && !looksLikeHtml(detail) ? clampUserError(detail) : undefined;
  if (status === 401) return t('error.sessionExpired');
  if (status === 429) return t('error.rateLimit');
  if (usable) return usable;
  return status ? `${t('error.requestFailed')}${suffix}` : t('error.network');
}
