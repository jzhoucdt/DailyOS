export const adminPath = '/api/v1/admin';

export type InviteStatus = 'active' | 'exhausted' | 'expired' | 'revoked';

export interface InviteCode {
  id: string;
  code: string;
  note: string | null;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  created_by: string | null;
  created_by_username: string | null;
  created_at: string;
  status: InviteStatus;
}

export interface AdminUser {
  id: string;
  username: string | null;
  email: string | null;
  is_admin: boolean;
  is_active: boolean;
  created_at: string;
  invited_by_code_id: string | null;
  invited_by_code: string | null;
}

/** Converts a datetime-local value (browser local time) to an ISO 8601 UTC string, or null when empty or invalid. */
export function toIsoUtc(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const badge = 'inline-flex items-center rounded-md px-1.5 py-0.5 text-11 font-medium';
export const badgeTones = {
  ok: `${badge} bg-[#2DBE60]/15 text-[#238A47] dark:text-[#6FD08F]`,
  warn: `${badge} bg-[#C5A66A]/20 text-[#8A6D2F] dark:text-[#D9BE86]`,
  danger: `${badge} bg-[color:color-mix(in_srgb,var(--priority-high)_12%,transparent)] text-[#A44F48] dark:text-[#E4958D]`,
  muted: `${badge} bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]`,
  accent: `${badge} bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] text-[color:var(--accent)]`,
} as const;
