export type ThemeMode = 'light' | 'dark';

export const coreKeys = ['accent', 'canvas', 'sidebar', 'surface', 'text', 'border'] as const;
export const priorityKeys = ['priorityHigh', 'priorityMedium', 'priorityLow', 'priorityNone'] as const;
export const themeKeys = [...coreKeys, ...priorityKeys] as const;

export type ThemeKey = (typeof themeKeys)[number];
export type ThemeColors = Record<ThemeKey, string>;

/** Factory palette: must stay in sync with the :root / .dark tokens in index.css. */
export const defaultColors: Record<ThemeMode, ThemeColors> = {
  light: {
    accent: '#5A4FD8',
    canvas: '#FFFFFF',
    sidebar: '#FAFAFA',
    surface: '#FFFFFF',
    text: '#16171A',
    border: '#E6E7EB',
    priorityHigh: '#E54D42',
    priorityMedium: '#F59E0B',
    priorityLow: '#5E8BC7',
    priorityNone: '#A9ADB6',
  },
  dark: {
    accent: '#8C84FF',
    canvas: '#0F1012',
    sidebar: '#121316',
    surface: '#17181B',
    text: '#ECEDEF',
    border: '#26272C',
    priorityHigh: '#F26B61',
    priorityMedium: '#FBBF24',
    priorityLow: '#6F9BD8',
    priorityNone: '#5D616C',
  },
};

export const themeLabels: Record<ThemeKey, string> = {
  accent: '品牌主色',
  canvas: '主画布背景',
  sidebar: '侧边栏 / 次级表面',
  surface: '卡片 / 浮层背景',
  text: '主文字色',
  border: '边框色',
  priorityHigh: '高优先级',
  priorityMedium: '中优先级',
  priorityLow: '低优先级',
  priorityNone: '无优先级',
};

export interface AccentPreset {
  id: string;
  label: string;
  light: string;
  dark: string;
}

export const accentPresets: readonly AccentPreset[] = [
  { id: 'indigo', label: 'DailyOS 靛紫', light: '#5A4FD8', dark: '#8C84FF' },
  { id: 'sky', label: '晴空蓝', light: '#2F6FED', dark: '#6EA2FF' },
  { id: 'teal', label: '松石青', light: '#0F8F8A', dark: '#3CC4BC' },
  { id: 'amber', label: '暖琥珀', light: '#C2670A', dark: '#F5A524' },
  { id: 'rose', label: '玫瑰红', light: '#D6336C', dark: '#FF7A9E' },
  { id: 'graphite', label: '极简石墨', light: '#3F434B', dark: '#B8BDC7' },
] as const;
