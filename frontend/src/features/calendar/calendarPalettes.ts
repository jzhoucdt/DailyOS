import { t } from '../../i18n';
export const CALENDAR_COLOR_THEMES: {
  id: string;
  name: string;
  preview: string[];
  tagColors: Record<string, string>;
}[] = [
  {
    id: 'airy',
    get name() { return t('calendar.paletteJapan'); },
    preview: ['#5A4FD8', '#2DBE60', '#8B5CF6', '#F59E0B', '#E54D42'],
    tagColors: {
      '#课程': '#5A4FD8',
      '#论文实验': '#8B5CF6',
      '#系统开发': '#2DBE60',
      '#组会': '#E54D42',
      '#健身': '#F59E0B',
      '#农历提醒': '#DE82A8',
      '#论文修改': '#8B5CF6',
      '#课程作业': '#5A4FD8',
    },
  },
  {
    id: 'morandi',
    get name() { return t('calendar.paletteMorandi'); },
    preview: ['#6B8FB8', '#6FA68C', '#9587B8', '#DDA368', '#D17E7A'],
    tagColors: {
      '#课程': '#6B8FB8',
      '#论文实验': '#9587B8',
      '#系统开发': '#6FA68C',
      '#组会': '#D17E7A',
      '#健身': '#DDA368',
      '#农历提醒': '#C48A9B',
      '#论文修改': '#9587B8',
      '#课程作业': '#6B8FB8',
    },
  },
  {
    id: 'glacier',
    get name() { return t('calendar.paletteGlacier'); },
    preview: ['#4E8AE6', '#45A9C4', '#6F7EE0', '#58AD94', '#7E8FA8'],
    tagColors: {
      '#课程': '#4E8AE6',
      '#论文实验': '#6F7EE0',
      '#系统开发': '#58AD94',
      '#组会': '#7E8FA8',
      '#健身': '#65A8C4',
      '#农历提醒': '#8E88CC',
      '#论文修改': '#6F7EE0',
      '#课程作业': '#4E8AE6',
    },
  },
  {
    id: 'cream',
    get name() { return t('calendar.paletteCream'); },
    preview: ['#EC975A', '#E37E8B', '#84BA74', '#DBA94E', '#6EA8AD'],
    tagColors: {
      '#课程': '#6EA8AD',
      '#论文实验': '#9B89D6',
      '#系统开发': '#84BA74',
      '#组会': '#E37E8B',
      '#健身': '#EC975A',
      '#农历提醒': '#DC8BA8',
      '#论文修改': '#9B89D6',
      '#课程作业': '#6EA8AD',
    },
  },
];
