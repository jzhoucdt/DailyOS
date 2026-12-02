import React, { useState } from 'react';
import {
  Calendar as CalendarIcon,
  Monitor,
  Pause,
  Play,
  Plus,
  Smartphone,
  Timer,
} from 'lucide-react';
import type { Task } from '../types';
import wallpaperDark from '../assets/images/wallpaper_morandi_dark_1795956949250.jpg';
import wallpaperLight from '../assets/images/wallpaper_morandi_light_1795956948488.jpg';
import { dayKey, formatDay, lunarDay } from '../utils/viewData';
import { TaskCheckbox } from './TaskCheckbox';

interface WidgetsPreviewViewProps {
  tasks: Task[];
  today: Date;
  onToggleTask: (id: string) => void;
  onAddTask: (task: Omit<Task, 'id'>) => void;
  isDark: boolean;
  focusRunning: boolean;
  focusSecondsLeft: number;
  focusTaskTitle?: string;
  onToggleFocus: () => void;
  isMobile?: boolean;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const WidgetsPreviewView: React.FC<WidgetsPreviewViewProps> = ({
  tasks,
  today,
  onToggleTask,
  onAddTask,
  isDark,
  focusRunning,
  focusSecondsLeft,
  focusTaskTitle,
  onToggleFocus,
  isMobile = false,
}) => {
  const [opacity, setOpacity] = useState(68);
  const [wallpaperChoice, setWallpaperChoice] = useState<'auto' | 'light' | 'dark'>('auto');
  const [widgetQuickTitle, setWidgetQuickTitle] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const useDarkBackdrop =
    wallpaperChoice === 'dark' || (wallpaperChoice === 'auto' && isDark);
  const backdropUrl = useDarkBackdrop ? wallpaperDark : wallpaperLight;

  const todayTasks = tasks.filter((t) => t.dueDate === dayKey(today)).slice(0, 5);
  const nextTask = todayTasks.find((task) => !task.completed);
  const alpha = opacity / 100;
  const widgetBg = useDarkBackdrop
    ? `rgba(34, 33, 31, ${alpha})`
    : `rgba(255, 255, 255, ${alpha})`;
  const widgetBorder = useDarkBackdrop
    ? 'rgba(240, 239, 234, 0.14)'
    : 'rgba(255, 255, 255, 0.65)';
  const widgetTextPrimary = useDarkBackdrop ? '#ECEDEF' : '#16171A';
  const widgetTextSecondary = useDarkBackdrop ? '#B4B0A8' : '#6A6760';

  const handleWidgetQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const title = widgetQuickTitle.trim();
    if (!title) return;
    onAddTask({
      title,
      description: '',
      completed: false,
      priority: 'none',
      listId: 'inbox',
      dueDate: dayKey(today),
      dueLabel: '今天',
      lunarTag: lunarDay(today),
      tags: [],
      subtasks: [],
      comments: [],
      attachments: [],
    });
    setWidgetQuickTitle('');
  };

  return (
    <div
      className={`flex-1 flex flex-col h-full min-w-0 overflow-y-auto ${
        isMobile ? 'px-4 pt-3 pb-24' : 'px-7 py-6'
      }`}
    >
      {/* Header + Opacity Control Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5 shrink-0">
        <div>
          <h1 className="text-22 font-semibold tracking-tight text-[color:var(--text-primary)]">
            小组件预览
          </h1>
          <p className="text-13 text-[color:var(--text-secondary)] mt-0.5">
            双端磨砂玻璃透明组件 · 支持直接勾选完成与实时不透明度调节
          </p>
        </div>

        {/* Interactive Opacity Slider & Wallpaper Switch */}
        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] px-4 py-2.5">
          <div className="flex items-center gap-3">
            <label
              htmlFor="widget-opacity-slider"
              className="text-xs font-medium text-[color:var(--text-secondary)] whitespace-nowrap"
            >
              磨砂不透明度
            </label>
            <input
              id="widget-opacity-slider"
              type="range"
              min={22}
              max={94}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="w-28 sm:w-36 morandi-slider"
            />
            <span className="text-xs font-mono-num font-semibold text-[color:var(--accent)] w-9 text-right">
              {opacity}%
            </span>
          </div>

          <div className="h-4 w-px bg-[color:var(--border-hairline)] hidden sm:block" />

          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[color:var(--surface-inset)]">
            {(
              [
                { id: 'auto', label: '随主题' },
                { id: 'light', label: '晨雾壁纸' },
                { id: 'dark', label: '暮山壁纸' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setWallpaperChoice(opt.id)}
                className={`px-2.5 py-1 rounded-md text-11-5 font-medium whitespace-nowrap shrink-0 transition-colors ${
                  wallpaperChoice === opt.id
                    ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                    : 'text-[color:var(--text-secondary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Simulated Wallpaper Stage */}
      <div className="relative flex-1 min-h-[540px] rounded-2xl overflow-hidden border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] flex flex-col justify-between">
        {/* Wallpaper Image with CSS Gradient Fallback */}
        <div
          className="absolute inset-0 bg-gradient-to-br from-[#EAE6DC] via-[#D4DCE4] to-[#C8D4CE] dark:from-[#1D2024] dark:via-[#25282E] dark:to-[#1C1B19]"
          aria-hidden="true"
        >
          {!imgFailed && (
            <img
              src={backdropUrl}
              alt="莫兰迪桌面模拟壁纸"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover transition-opacity duration-500"
            />
          )}
          <div
            className="absolute inset-0"
            style={{
              background: useDarkBackdrop
                ? 'linear-gradient(180deg, rgba(25,25,24,0.18) 0%, rgba(25,25,24,0.42) 100%)'
                : 'linear-gradient(180deg, rgba(250,249,246,0.08) 0%, rgba(31,35,41,0.12) 100%)',
            }}
          />
        </div>

        {/* Frosted Widgets Showcase Grid */}
        <div
          className={`relative z-10 flex-1 p-5 sm:p-8 grid gap-7 items-start ${
            isMobile ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
          }`}
        >
          {/* 1. Windows Desktop Todo Widget */}
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-white drop-shadow-xs">
              <Monitor className="w-3.5 h-3.5" />
              <span>Windows 桌面透明清单组件</span>
            </div>

            <div
              className="rounded-2xl p-5 backdrop-blur-xl shadow-lg transition-all duration-150"
              style={{
                backgroundColor: widgetBg,
                border: `1px solid ${widgetBorder}`,
                color: widgetTextPrimary,
              }}
            >
              <div className="flex items-center justify-between mb-3.5">
                <div>
                  <div className="text-15 font-semibold">今日待办 · 日序</div>
                  <div
                    className="text-11-5 mt-0.5 tabular-nums"
                    style={{ color: widgetTextSecondary }}
                  >
                    {formatDay(today)} · {lunarDay(today)}
                  </div>
                </div>
                <span
                  className="text-xs font-mono-num font-semibold"
                  style={{ color: 'var(--accent)' }}
                >
                  {todayTasks.filter((t) => !t.completed).length} 待完成
                </span>
              </div>

              <div className="space-y-2">
                {todayTasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center gap-2.5 py-1.5 px-2 -mx-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors"
                  >
                    <TaskCheckbox
                      size="sm"
                      checked={task.completed}
                      priority={task.priority}
                      onChange={() => onToggleTask(task.id)}
                      label={`桌面组件勾选 ${task.title}`}
                    />
                    <span
                      className={`flex-1 text-13 truncate ${
                        task.completed ? 'line-through opacity-50' : 'font-medium'
                      }`}
                    >
                      {task.title}
                    </span>
                    <span
                      className="text-11 tabular-nums shrink-0"
                      style={{ color: widgetTextSecondary }}
                    >
                      {task.dueLabel.split(' · ')[1] || '今天'}
                    </span>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleWidgetQuickAdd}
                className="mt-3.5 pt-3 flex items-center gap-2"
                style={{ borderTop: `1px solid ${widgetBorder}` }}
              >
                <Plus
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: widgetTextSecondary }}
                />
                <input
                  type="text"
                  value={widgetQuickTitle}
                  onChange={(e) => setWidgetQuickTitle(e.target.value)}
                  placeholder="快速记一条今日待办..."
                  className="flex-1 bg-transparent text-xs focus:outline-none placeholder:opacity-60"
                  style={{ color: widgetTextPrimary }}
                />
                {widgetQuickTitle.trim() && (
                  <button
                    type="submit"
                    className="text-11 font-medium px-2 py-0.5 rounded-md bg-[color:var(--accent)] text-[color:var(--on-accent)]"
                  >
                    添加
                  </button>
                )}
              </form>
            </div>
          </div>

          {/* 2. Android Home-Screen Widgets */}
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-white drop-shadow-xs">
              <Smartphone className="w-3.5 h-3.5" />
              <span>Android 桌面微件组 (4×2 + 2×2)</span>
            </div>

            <div className="space-y-4">
              {/* Android Mini Calendar & Focus Status Card (2-column split) */}
              <div className="grid grid-cols-2 gap-3.5">
                {/* Mini Calendar Widget */}
                <div
                  className="rounded-2xl p-4 backdrop-blur-xl shadow-lg flex flex-col justify-between min-h-[144px]"
                  style={{
                    backgroundColor: widgetBg,
                    border: `1px solid ${widgetBorder}`,
                    color: widgetTextPrimary,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="text-11 font-semibold"
                      style={{ color: '#E54D42' }}
                    >
                      周三 · 班
                    </span>
                    <CalendarIcon
                      className="w-3.5 h-3.5"
                      style={{ color: widgetTextSecondary }}
                    />
                  </div>
                  <div>
                    <div className="text-3xl font-semibold tabular-nums leading-none">
                      {String(today.getDate()).padStart(2, '0')}
                    </div>
                    <div
                      className="text-11-5 mt-1.5"
                      style={{ color: widgetTextSecondary }}
                    >
                      {today.getMonth() + 1}月 · {lunarDay(today)}
                    </div>
                  </div>
                  <div
                    className="text-11 truncate pt-2"
                    style={{
                      borderTop: `1px solid ${widgetBorder}`,
                      color: widgetTextSecondary,
                    }}
                  >
                    {nextTask ? `下项：${nextTask.title}` : '暂无待办'}
                  </div>
                </div>

                {/* Live Focus Status Widget */}
                <div
                  className="rounded-2xl p-4 backdrop-blur-xl shadow-lg flex flex-col justify-between min-h-[144px]"
                  style={{
                    backgroundColor: widgetBg,
                    border: `1px solid ${widgetBorder}`,
                    color: widgetTextPrimary,
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="text-11 font-semibold"
                      style={{ color: '#2DBE60' }}
                    >
                      {focusRunning ? '专注进行中' : '番茄就绪'}
                    </span>
                    <Timer
                      className="w-3.5 h-3.5"
                      style={{ color: '#2DBE60' }}
                    />
                  </div>

                  <div>
                    <div className="text-2xl font-semibold font-mono-num leading-none">
                      {formatTimer(focusSecondsLeft)}
                    </div>
                    <div
                      className="text-11 mt-1.5 truncate"
                      style={{ color: widgetTextSecondary }}
                    >
                      {focusTaskTitle ?? '自由专注'}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onToggleFocus}
                    className="w-full py-1.5 rounded-xl text-11-5 font-medium text-white flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90"
                    style={{ backgroundColor: focusRunning ? 'var(--priority-medium)' : 'var(--accent)' }}
                  >
                    {focusRunning ? (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>暂停番茄</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        <span>立即开始</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Android Today List Widget */}
              <div
                className="rounded-2xl p-4 backdrop-blur-xl shadow-lg"
                style={{
                  backgroundColor: widgetBg,
                  border: `1px solid ${widgetBorder}`,
                  color: widgetTextPrimary,
                }}
              >
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-semibold">今日清单 · 快捷勾选</span>
                  <span
                    className="text-11 tabular-nums"
                    style={{ color: widgetTextSecondary }}
                  >
                    已同步至手机桌面
                  </span>
                </div>
                <div className="space-y-1.5">
                  {todayTasks.slice(0, 3).map((task) => (
                    <div key={task.id} className="flex items-center gap-2.5 py-1">
                      <TaskCheckbox
                        size="sm"
                        checked={task.completed}
                        priority={task.priority}
                        onChange={() => onToggleTask(task.id)}
                        label={`安卓组件勾选 ${task.title}`}
                      />
                      <span
                        className={`text-xs truncate flex-1 ${
                          task.completed ? 'line-through opacity-50' : ''
                        }`}
                      >
                        {task.title}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Simulated Windows Taskbar Strip at Bottom */}
        {!isMobile && (
          <div
            className="relative z-10 h-10 px-5 backdrop-blur-md flex items-center justify-between text-11"
            style={{
              backgroundColor: useDarkBackdrop
                ? 'rgba(25, 25, 24, 0.55)'
                : 'rgba(250, 249, 246, 0.58)',
              borderTop: `1px solid ${widgetBorder}`,
              color: widgetTextPrimary,
            }}
          >
            <div className="flex items-center gap-2 font-medium">
              <span className="w-2 h-2 rounded-xs bg-[color:var(--accent)]" />
              <span>日序桌面组件引擎</span>
            </div>
            <div className="flex items-center gap-4 tabular-nums opacity-80">
              <span>已贴靠桌面 · 穿透模式关闭</span>
              <span>{today.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · {dayKey(today).replaceAll('-', '/')}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
