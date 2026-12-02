import { Bell, Info, KeyRound, LayoutList, Monitor, Smartphone, Sun, UserRound, type LucideIcon } from 'lucide-react';

export type SectionId =
  | 'profile' | 'sessions' | 'tokens'
  | 'appearance' | 'navigation'
  | 'reminders' | 'local'
  | 'about';

export type SectionGroup = 'account' | 'preferences' | 'device' | 'about';

export interface SettingsEnv {
  isDesktop: boolean;
  isAndroid: boolean;
  notifySupported: boolean;
}

export interface SectionMeta {
  id: SectionId;
  title: string;
  caption: string;
  group: SectionGroup;
  icon: LucideIcon;
  keywords?: string[];
  visible: (env: SettingsEnv) => boolean;
}

export const GROUP_ORDER: SectionGroup[] = ['account', 'preferences', 'device', 'about'];
export const GROUP_LABELS: Record<SectionGroup, string> = {
  account: '账号',
  preferences: '偏好',
  device: '设备',
  about: '关于',
};

const everywhere = () => true;

export const SECTIONS: SectionMeta[] = [
  { id: 'profile', title: '个人资料', caption: '头像、昵称与个人简介', group: 'account', icon: UserRound, keywords: ['头像', '昵称', '简介'], visible: everywhere },
  { id: 'sessions', title: '已登录设备', caption: '查看并移除已登录的设备', group: 'account', icon: Monitor, keywords: ['会话', '设备', '登录'], visible: everywhere },
  { id: 'tokens', title: 'MCP 访问令牌', caption: '生成与撤销 MCP 访问令牌', group: 'account', icon: KeyRound, keywords: ['mcp', 'token', '令牌'], visible: everywhere },
  { id: 'appearance', title: '外观与专注', caption: '主题、周视图与默认番茄钟', group: 'preferences', icon: Sun, keywords: ['主题', '深色', '番茄钟', '触觉'], visible: everywhere },
  { id: 'navigation', title: '导航与首页', caption: '默认首页与底部导航栏', group: 'preferences', icon: LayoutList, keywords: ['首页', '底部导航'], visible: everywhere },
  {
    id: 'reminders', title: '提醒与后台', caption: '任务通知、提醒样式与后台保活', group: 'device', icon: Bell, keywords: ['通知', '提醒', '保活'],
    visible: (env) => (!env.isDesktop && env.notifySupported) || env.isDesktop,
  },
  {
    id: 'local', title: '本机功能', caption: '桌面小组件与开机启动', group: 'device', icon: Smartphone, keywords: ['小组件', '开机启动'],
    visible: (env) => env.isDesktop,
  },
  { id: 'about', title: '关于 DailyOS', caption: '版本信息与检查更新', group: 'about', icon: Info, keywords: ['版本', '更新'], visible: everywhere },
];

export function getSectionMeta(id: SectionId): SectionMeta {
  return SECTIONS.find((section) => section.id === id) ?? SECTIONS[0]!;
}
