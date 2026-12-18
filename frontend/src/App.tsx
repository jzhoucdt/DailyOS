import { t, useI18n, type MessageKey } from './i18n';
import { liveQuery } from 'dexie';
import { Ban, BarChart3, Calendar, CalendarDays, Camera, Check, CheckCircle2, Filter, Inbox, Moon, MoreHorizontal, Pencil, PanelLeftClose, PanelLeftOpen, Plus, RotateCcw, Settings2, Sparkles, Sun, SunMedium, Timer, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type FormEvent } from 'react';
import { AnimatePresence } from 'motion/react';
import { AddTagDialog } from './components/AddTagDialog';
import { HalfSheet } from './components/HalfSheet';
import { MobileNavDrawer } from './components/MobileNavDrawer';
import { useBackdropDismiss } from './lib/useBackdropDismiss';
import { dispatchCloseTopOverlay, useCloseTopOverlay } from './lib/useCloseTopOverlay';
import { fileToAvatarDataUrl, readLocalAvatar, writeLocalAvatar } from './lib/avatarImage';
import { CalendarView } from './components/CalendarView';
import type { DateTimeRangeValue } from './components/DateTimeRangeSheet';
import { ProductionFocusView } from './components/FocusView';
import { HabitsView } from './components/HabitsView';
import { isScheduledOn } from './features/habits/habitSchedule';
import { StatsView } from './components/StatsView';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { TaskWorkspaceLayout, useTaskWorkspaceViewport } from './components/TaskWorkspaceLayout';
import { TasksView } from './components/TasksView';
import { AuthView } from './features/auth/AuthView';
import { hasRevocationNotice, subscribeRevocationNotice } from './sessionLifecycle';
import { OidcCallbackFeedback } from './features/auth/OidcCallbackFeedback';
import { useOidcCallback } from './features/auth/useOidcCallback';
import { isDemoMode } from './demo/demoMode';
import { FloatingFocusPill } from './features/focus/FloatingFocusPill';
import { useFocusSession } from './features/focus/useFocusSession';
import { SettingsView } from './features/settings/SettingsView';
import { getMobileHistory, pushMobileHistory, subscribeNavigation } from './features/navigation/mobileHistory';
import { childProjectIds, matchSmartFilter, tagLabel } from './features/tasks/taskData';
import { defaultNavPrefs, navLabels, pinnedInOrder, readLocalNavPrefs, resolveHome } from './features/navigation/navPrefs';
import { useNavPrefs } from './features/navigation/useNavPrefs';
import { applyOrder, moveId, readLocalTagOrder, writeLocalTagOrder } from './features/navigation/sidebarOrder';
import { ProjectFormDialog } from './components/ProjectFormDialog';
import { startTaskAttachmentUploads } from './features/tasks/taskFiles';
import { taskRange } from './features/tasks/taskTiming';
import { subscribeAndroidBack } from './native/androidBridge';
import { isTauri, onDesktopTaskReminderOpen, sendNativeToast } from './native/tauriBridge';
import { APP_VERSION, checkLatestRelease, compareSemver, detectUpdatePlatform, dismissUpdate, downloadAndInstallUpdate, isUpdateDismissed, type ReleaseInfo } from './lib/appUpdater';
import { deliverWebTaskReminder } from './native/webNotifications';
import { VersionHintBanner } from './components/VersionHintBanner';
import { AnnouncementBanner } from './components/AnnouncementBanner';
import { useActiveAnnouncements } from './lib/useActiveAnnouncements';
import { ReminderLayer } from './components/ReminderLayer';
import { useFlipList } from './lib/useFlipList';
import { apiClient, db, deleteEntity, refreshPreferences, refreshProfile, saveProfile, startNativeWorkspace, syncEngine, syncPendingPreferences, updatePreferences, useEntities, usePreferences, useUserId } from './runtime';
import { ThemeProvider, useResolvedTheme } from './theme/ThemeProvider';
import type { ListId, NavTab, Task } from './types';
import { useWorkspaceData } from './useWorkspaceData';
import { dayKey, formatDay, lunarDay, shiftDay, toFocusLogs } from './utils/viewData';

const railItems: { id: NavTab; labelKey: MessageKey; icon: ComponentType<{ className?: string }> }[] = [
  { id: 'tasks', labelKey: 'app.nav.tasks', icon: CheckCircle2 },
  { id: 'calendar', labelKey: 'app.nav.calendar', icon: Calendar },
  { id: 'focus', labelKey: 'app.nav.focus', icon: Timer },
  { id: 'habits', labelKey: 'app.nav.habits', icon: Sparkles },
  { id: 'stats', labelKey: 'app.nav.stats', icon: BarChart3 },
  { id: 'filters', labelKey: 'app.nav.filters', icon: Filter },
  { id: 'settings', labelKey: 'app.nav.settings', icon: Settings2 },
];
declare global { interface Window { __dailyosHandleBack?: () => boolean } }

const getActiveTab = () => railItems.find(({ id }) => id === window.location.hash.slice(2))?.id ?? resolveHome(readLocalNavPrefs() ?? defaultNavPrefs);
const backInHistory = () => window.history.back();
const subscribeSession = (callback: () => void) => apiClient.subscribeSession(callback);
const getAuthenticated = () => apiClient.getWorkspaceKey();

function useSyncStatus(userId: string) {
  const [counts, setCounts] = useState({ pending: 0, conflicts: 0 });
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const subscription = liveQuery(() => db.outbox.toArray()).subscribe({ next: (entries) => setCounts({
      pending: entries.filter((entry) => entry.status === 'pending').length,
      conflicts: entries.filter((entry) => entry.status === 'conflict' || entry.status === 'failed').length,
    }) });
    return () => subscription.unsubscribe();
  }, [userId]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  if (isDemoMode() && !counts.conflicts && !counts.pending) {
    return t('app.sync.local');
  }
  return counts.conflicts ? t('app.sync.conflicts', { count: counts.conflicts }) : !online || counts.pending ? t('app.sync.pending', { count: counts.pending }) : t('app.sync.online');
}

function getGreeting(hour: number, name: string) {
  if (hour >= 5 && hour < 9) return { headline: t('app.greeting.early', { name }), subtitle: t('app.greeting.earlyNote') };
  if (hour >= 9 && hour < 12) return { headline: t('app.greeting.morning', { name }), subtitle: t('app.greeting.morningNote') };
  if (hour >= 12 && hour < 14) return { headline: t('app.greeting.noon', { name }), subtitle: t('app.greeting.noonNote') };
  if (hour >= 14 && hour < 18) return { headline: t('app.greeting.afternoon', { name }), subtitle: t('app.greeting.afternoonNote') };
  if (hour >= 18 && hour < 23) return { headline: t('app.greeting.evening', { name }), subtitle: t('app.greeting.eveningNote') };
  return { headline: t('app.greeting.late', { name }), subtitle: t('app.greeting.lateNote') };
}

function Workspace({ inDemoShell }: { inDemoShell: boolean }) {
  const { t } = useI18n();
  const userId = useUserId();
  const preferences = usePreferences();
  const navPrefs = useNavPrefs();
  const isDark = useResolvedTheme() === 'dark';
  const taskViewport = useTaskWorkspaceViewport();
  const isMobile = taskViewport === 'mobile';
  const activeTab = useSyncExternalStore(subscribeNavigation, getActiveTab, () => 'tasks');
  const mobileHistory = useSyncExternalStore(subscribeNavigation, getMobileHistory, () => null);
  const mobileMoreOpen = isMobile && mobileHistory?.page === 'more';
  const mobileSettings = isMobile && activeTab === 'settings' && !mobileMoreOpen;
  const settingsHasPreviousView = mobileHistory?.page === 'settings';
  const settingsSection = mobileHistory?.page === 'settings-detail' ? mobileHistory.section : null;
  const isTaskWorkspace = activeTab === 'tasks' || activeTab === 'filters';
  const [activeList, setActiveList] = useState<ListId>('today');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const [quickAdd, setQuickAdd] = useState<{ request: number; schedule?: DateTimeRangeValue }>({ request: 0 });
  const clearQuickAdd = useCallback(() => setQuickAdd({ request: 0 }), []);
  const [now, setNow] = useState(() => new Date());
  const [profile] = useEntities('userProfile');
  const [avatar, setAvatar] = useState<{ fileId: string; url: string }>();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [draftUserName, setDraftUserName] = useState('');
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [tagMenu, setTagMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [deletingTag, setDeletingTag] = useState<{ id: string; label: string; count: number } | null>(null);
  const [projectDialog, setProjectDialog] = useState<{ id?: string } | null>(null);
  const [projectMenu, setProjectMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const profileBackdrop = useBackdropDismiss(profileMenuOpen, () => setProfileMenuOpen(false));
  const projectBackdrop = useBackdropDismiss(Boolean(projectMenu), () => setProjectMenu(null));
  const tagBackdrop = useBackdropDismiss(Boolean(tagMenu), () => setTagMenu(null));
  const [deletingProject, setDeletingProject] = useState<{ id: string; name: string; count: number } | null>(null);
  const [drag, setDrag] = useState<{ kind: 'project' | 'tag'; id: string; live?: string[] } | null>(null);
  const data = useWorkspaceData(now);
  const { records, tasks, customLists, tagColors, filters, habits, report } = data;
  const focus = useFocusSession();
  const isFocusRunning = focus.active?.status === 'running';
  const syncStatus = useSyncStatus(userId);
  const announcements = useActiveAnnouncements();
  const userName = profile?.nickname?.trim() || t('app.friend');
  const dataAvatar = preferences.avatarDataUrl || readLocalAvatar(userId) || undefined;
  const serverAvatar = avatar && avatar.fileId === profile?.avatarFileId ? avatar.url : undefined;
  const isCustomAvatar = Boolean(dataAvatar || serverAvatar);
  const userAvatar = dataAvatar ?? serverAvatar ?? `${isDemoMode() ? import.meta.env.BASE_URL : '/'}icons/dailyos-logo.svg`;
  const greeting = getGreeting(now.getHours(), userName);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  useEffect(() => {
    if (userId) void refreshProfile().catch(() => undefined);
  }, [userId]);
  useEffect(() => syncEngine.subscribeEvents((event) => {
    if (event.type === 'preferences_updated') void refreshPreferences(userId).catch(() => undefined);
  }), [userId]);
  useEffect(() => {
    if (!userId) return;
    const flush = () => { void syncPendingPreferences(userId).catch(() => undefined); };
    window.addEventListener('online', flush);
    flush();
    return () => window.removeEventListener('online', flush);
  }, [userId]);
  useEffect(() => startTaskAttachmentUploads(db, apiClient, syncEngine, userId), [userId]);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const unlisten = onDesktopTaskReminderOpen((taskId) => {
      if (!active) return;
      window.location.hash = '/tasks';
      setSelectedTaskId(taskId);
    }).catch((error: unknown) => console.error('DailyOS reminder navigation listener failed', error));
    return () => {
      active = false;
      void unlisten.then((stop) => stop?.());
    };
  }, []);
  useEffect(() => {
    const fileId = profile?.avatarFileId;
    if (!fileId) return;
    let cancelled = false;
    let url: string | undefined;
    void apiClient.requestBlob(`/files/${encodeURIComponent(fileId)}`).then((blob) => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setAvatar({ fileId, url });
    }).catch(() => undefined);
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [profile?.avatarFileId]);

  const [update, setUpdate] = useState<ReleaseInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateToast, setUpdateToast] = useState('');
  useEffect(() => {
    if (!updateToast) return;
    const timer = window.setTimeout(() => setUpdateToast(''), 4200);
    return () => window.clearTimeout(timer);
  }, [updateToast]);
  const installUpdate = async () => {
    if (!update || updateBusy) return;
    setUpdateBusy(true);
    try {
      const result = await downloadAndInstallUpdate(update);
      setUpdateToast(result.message ?? (result.ok ? t('app.update.started') : t('app.update.failed')));
    } catch (error) {
      setUpdateToast(t('app.update.error', { message: error instanceof Error ? error.message : t('app.retryLater') }));
    } finally {
      setUpdateBusy(false);
    }
  };
  useEffect(() => {
    const platform = detectUpdatePlatform();
    if (!platform || sessionUpdateChecked) return;
    sessionUpdateChecked = true;
    void checkLatestRelease(apiClient.resolveUrl('').href, platform).then((latest) => {
      if (!latest || compareSemver(latest.version, APP_VERSION) <= 0 || isUpdateDismissed(latest.version)) return;
      setUpdate(latest);
      const version = latest.version.replace(/^v/i, '');
      const title = t('app.update.released', { version });
      const body = latest.notes ? latest.notes.slice(0, 120) : t('app.update.downloadNote');
      if (platform === 'windows') void sendNativeToast(title, body);
      else void deliverWebTaskReminder('app-update', title, body).catch(() => false);
    });
  }, []);

  const setActiveTab = (tab: NavTab) => {
    setProfileMenuOpen(false);
    if (tab !== activeTab && activeTab === 'calendar') setSelectedTaskId(null);
    if (isMobile && tab === 'settings' && (tab !== activeTab || mobileMoreOpen)) {
      pushMobileHistory({ page: 'settings' }, '#/settings');
    } else if (mobileMoreOpen && tab === activeTab) {
      backInHistory();
    } else {
      window.location.hash = `/${tab}`;
    }
  };
  const backState = useRef<() => boolean>(() => false);
  backState.current = () => {
    if (dispatchCloseTopOverlay()) return true;
    if (mobileMoreOpen || (mobileSettings && (settingsSection || settingsHasPreviousView))) {
      backInHistory();
      return true;
    }
    if (activeTab === 'tasks') return false;
    setActiveTab('tasks');
    return true;
  };
  useEffect(() => {
    window.__dailyosHandleBack = () => backState.current();
    return () => { delete window.__dailyosHandleBack; };
  }, []);
  const handlesAndroidBack = mobileMoreOpen || mobileSettings;
  useEffect(() => {
    if (handlesAndroidBack) return subscribeAndroidBack(() => backState.current());
  }, [handlesAndroidBack]);
  useCloseTopOverlay(Boolean(update), () => { if (update) dismissUpdate(update.version); setUpdate(null); });
  const openTask = (id: string) => { setSelectedTaskId(id); };
  const startFocus = (id: string) => { setFocusTaskId(id); setActiveTab('focus'); };
  const requestTask = (schedule?: DateTimeRangeValue) => {
    setSelectedTaskId(null);
    setActiveTab('tasks');
    setQuickAdd((previous) => ({ request: previous.request + 1, schedule }));
  };
  const toggleDark = () => { void updatePreferences({ theme: isDark ? 'light' : 'dark' }).catch(report); };
  const handleAvatarUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      writeLocalAvatar(userId, dataUrl);
      await updatePreferences({ avatarDataUrl: dataUrl });
      setProfileMenuOpen(false);
    } catch (error) { report(error); }
  };
  const handleChangeAvatarFile = async (file: File) => {
    const dataUrl = await fileToAvatarDataUrl(file);
    writeLocalAvatar(userId, dataUrl);
    await updatePreferences({ avatarDataUrl: dataUrl });
  };
  const handleResetAvatar = () => {
    writeLocalAvatar(userId, null);
    void updatePreferences({ avatarDataUrl: null }).catch(report);
    if (profile?.avatarFileId) void saveProfile({ avatarFileId: null }).catch(report);
  };
  const handleSaveUserName = (event: FormEvent) => {
    event.preventDefault();
    void saveProfile({ nickname: draftUserName.trim() || null }).then(() => setProfileMenuOpen(false)).catch(report);
  };
  const handleAddTask = async (task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue) => {
    try {
      const id = await data.addTask(task, schedule);
      if (!isMobile && activeTab === 'tasks') setSelectedTaskId(id);
    } catch (error) { report(error); throw error; }
  };
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
  const selectedRecord = records.find(({ id }) => id === selectedTaskId);
  const today = dayKey(now);
  const todayHabits = habits.filter((habit) => habit.schedule?.showInToday !== false && (!habit.schedule || isScheduledOn(habit.schedule, now)));
  const nextWeek = dayKey(shiftDay(now, 6));
  const liveTasks = tasks.filter((task) => task.status !== 'abandoned');
  const openTasks = liveTasks.filter((task) => !task.completed);
  const inboxCount = openTasks.filter((task) => task.listId === 'inbox').length;
  const abandonedCount = tasks.filter((task) => task.status === 'abandoned').length;
  const todayCount = openTasks.filter((task) => task.dueDate === today).length;
  const next7Count = openTasks.filter((task) => task.dueDate >= today && task.dueDate <= nextWeek).length;
  const activeFilter = filters.find(({ id }) => id === activeList);
  const projectScope = data.projects.some(({ id }) => id === activeList) ? childProjectIds(data.projects, activeList) : null;
  const visibleTasks = activeFilter ? tasks.filter((task) => {
    const record = records.find(({ id }) => id === task.id);
    return record && matchSmartFilter(record, activeFilter.query, today);
  }) : tasks;

  const tagLabels = data.tags.map(({ name }) => tagLabel(name));
  const tagOrder = preferences.tagOrder ?? readLocalTagOrder(userId);
  const tagItems = applyOrder(data.tags.map((tag) => ({
    id: tag.id, label: tagLabel(tag.name), color: tag.colorHex,
    count: openTasks.filter((task) => task.tags.includes(tagLabel(tag.name))).length,
  })), tagOrder);
  const editingProject = projectDialog?.id ? data.projects.find(({ id }) => id === projectDialog.id) : undefined;
  const excludedFolderIds = isDemoMode() && editingProject ? childProjectIds(data.projects, editingProject.id) : undefined;
  const requestDeleteProject = (id: string) => {
    const project = data.projects.find((item) => item.id === id);
    if (project) setDeletingProject({ id, name: project.name, count: tasks.filter((task) => task.listId === id).length });
  };
  // Live reorder: the sidebar rows re-order on dragover (FLIP glide); the final order is committed once on drop/dragend.
  const baseProjectIds = customLists.map(({ id }) => id);
  const baseTagIds = tagItems.map(({ id }) => id);
  const liveIds = drag?.live;
  const shownProjects = drag?.kind === 'project' && liveIds ? applyOrder(customLists, liveIds) : customLists;
  const shownTags = drag?.kind === 'tag' && liveIds ? applyOrder(tagItems, liveIds) : tagItems;
  const sidebarFlip = useFlipList(`${shownProjects.map(({ id }) => id).join('|')}#${shownTags.map(({ id }) => id).join('|')}`);
  const dragProps = (kind: 'project' | 'tag', id: string, ids: string[], commit: (order: string[]) => void) => {
    const finish = () => {
      const order = drag?.live;
      setDrag(null);
      if (order && order.join('|') !== ids.join('|')) commit(order);
    };
    return {
      draggable: true,
      onDragStart: (event: React.DragEvent) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
        setDrag({ kind, id, live: [...ids] });
      },
      onDragOver: (event: React.DragEvent) => {
        if (drag?.kind !== kind || !drag.live) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (drag.id === id) return;
        const next = moveId(drag.live, drag.id, id);
        if (next.join('|') === drag.live.join('|')) return;
        sidebarFlip.snapshot();
        setDrag({ ...drag, live: next });
      },
      onDrop: (event: React.DragEvent) => {
        if (drag?.kind !== kind) return;
        event.preventDefault();
        finish();
      },
      onDragEnd: finish,
    };
  };
  const dropHighlight = (kind: 'project' | 'tag', id: string) => drag?.kind === kind && drag.id === id
    ? 'opacity-40 scale-[0.98] bg-[color:color-mix(in_srgb,var(--accent)_6%,transparent)] ring-1 ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]' : '';
  const commitProjectOrder = (order: string[]) => { void data.reorderProjects(order).catch(report); };
  const commitTagOrder = (order: string[]) => {
    writeLocalTagOrder(userId, order);
    void updatePreferences({ tagOrder: order }).catch(report);
  };
  const activeTagLabel = activeList.startsWith('tag:') ? activeList.slice(4) : undefined;
  const editingTag = data.tags.find(({ id }) => id === editingTagId);
  const requestDeleteTag = (id: string) => {
    const tag = tagItems.find((item) => item.id === id);
    if (tag) setDeletingTag({ id, label: tag.label, count: tasks.filter((task) => task.tags.includes(tag.label)).length });
  };
  const selectList = (id: ListId) => {
    setActiveList(id);
    if (activeTab === 'filters') window.location.hash = '/tasks';
  };

  const taskDetail = (isTaskWorkspace || activeTab === 'calendar') && (
    <TaskDetailDrawer task={selectedTask} onClose={() => setSelectedTaskId(null)}
      customLists={customLists} onUpdateTask={data.updateTask} availableTags={tagItems} onUpsertTag={data.upsertTag}
      schedule={selectedRecord ? taskRange(selectedRecord, true) : undefined}
      blockSchedule={selectedRecord ? taskRange(selectedRecord) : undefined}
      onDeleteTask={async (id) => { await deleteEntity('task', id); }}
      onStartFocusWithTask={startFocus} onUploadAttachments={data.uploadAttachments} onOpenAttachment={data.openAttachment}
      onRemoveAttachment={async (_taskId, id) => { await deleteEntity('attachment', id); }}
      presentation={isTaskWorkspace ? taskViewport : 'mobile'} />
  );

  const workspaceView = (
    <>
      {isTaskWorkspace && <TaskWorkspaceLayout viewport={taskViewport} selectedTaskId={selectedTask?.id ?? null} detail={taskDetail}>
        <TasksView tasks={activeTab === 'filters' ? tasks : visibleTasks} activeList={activeTab === 'filters' ? 'filter' : activeFilter ? 'filter' : activeList} selectedTaskId={selectedTaskId} onSelectTask={setSelectedTaskId}
          onToggleTask={data.toggleTask} onAddTask={handleAddTask} onRescheduleTask={data.rescheduleTasks}
          tagColors={tagColors} tagLabels={tagLabels} customLists={customLists} quickAddRequest={quickAdd.request} initialSchedule={quickAdd.schedule}
          onQuickAddHandled={clearQuickAdd} scopedProjectIds={projectScope ?? undefined}
          customFilters={filters} activeFilterId={activeTab === 'filters' ? undefined : activeFilter?.id} onSelectFilter={selectList}
          onSelectList={selectList} isMobile={isMobile} onOpenMenu={() => setMobileDrawerOpen(true)}
          activeTagLabel={activeTab === 'tasks' ? activeTagLabel : undefined} tagItems={tagItems} onAddTag={() => setTagDialogOpen(true)} onEditTag={setEditingTagId} onDeleteTag={requestDeleteTag}
          todayHabits={todayHabits} onToggleHabit={(id) => { void data.toggleHabitDate(id, today).catch(report); }} />
      </TaskWorkspaceLayout>}
      {activeTab === 'calendar' && <>
        <CalendarView isDark={isDark} isMobile={isMobile} onCreateTask={requestTask} onOpenTask={openTask} onRestoreTask={data.reopenTask} onToggleTask={data.toggleTask} customLists={customLists} onAddTask={handleAddTask} availableTags={tagItems} onUpsertTag={data.upsertTag} />
        {taskDetail}
      </>}
      {activeTab === 'focus' && <ProductionFocusView controller={focus} tasks={liveTasks} habits={habits} initialTaskId={focusTaskId}
        defaultPomodoroMinutes={preferences.defaultPomodoroMin} isMobile={isMobile} />}
      {activeTab === 'habits' && <HabitsView habits={data.allHabits} days={data.habitDays} checkins={data.checkins} now={now}
        onToggleDate={(id, date) => { void data.toggleHabitDate(id, date).catch(report); }}
        onSaveHabit={async (input) => { await data.saveHabit(input); }}
        onSetArchived={(id, archived) => { void data.setHabitArchived(id, archived).catch(report); }}
        onDeleteHabit={(id) => { void data.removeHabit(id).catch(report); }} isMobile={isMobile} />}
      {activeTab === 'stats' && <StatsView tasks={liveTasks} habits={habits} focusLogs={toFocusLogs(focus.sessions, records)}
        customLists={customLists} checkins={data.checkins} now={now} isMobile={isMobile}
        savedCanvas={preferences.statsCanvas} onSaveCanvas={(canvas) => { void updatePreferences({ statsCanvas: canvas }).catch(report); }} />}
      {activeTab === 'settings' && <div className={`min-w-0 min-h-0 flex-1 h-full overflow-y-auto ${isMobile ? 'pb-[4.4rem]' : ''}`}>
        <SettingsView avatarUrl={userAvatar} avatarCustom={isCustomAvatar} onChangeAvatar={handleChangeAvatarFile}
          navigation={{
            selected: settingsSection,
            open: (section) => pushMobileHistory({ page: 'settings-detail', section }),
            back: backInHistory,
            backToPrevious: settingsHasPreviousView ? backInHistory : undefined,
          }} />
      </div>}
    </>
  );

  const navItem = (id: NavTab) => railItems.find((item) => item.id === id)!;
  const mobileItems = pinnedInOrder(navPrefs).map((id) => ({ ...navItem(id), label: navLabels[id] }));
  const moreItems = navPrefs.order.filter((id) => !navPrefs.pinned.includes(id)).map(navItem);
  const railNav = navPrefs.order.map(navItem);
  const openMore = () => { if (!mobileMoreOpen) pushMobileHistory({ page: 'more' }); };
  const isMoreTabActive = mobileMoreOpen || !mobileItems.some((item) => item.id === activeTab);
  const mobileView = (
    <div className="flex-1 w-full flex flex-col min-h-0 relative overflow-hidden bg-[color:var(--canvas)]">
      <main id="workspace" tabIndex={-1} className={`flex flex-1 min-h-0 min-w-0 overflow-hidden ${inDemoShell ? '' : 'pt-[env(safe-area-inset-top)]'}`}>
        {mobileMoreOpen ? (
          <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24 space-y-5 animate-fade-in">
            <button type="button" onClick={() => setActiveTab('settings')} className="flex items-center gap-3.5 text-left">
              <div className="w-12 h-12 rounded-full overflow-hidden ring-1 ring-[color:var(--border-hairline)] shrink-0">
                <img src={userAvatar} alt="" className={`w-full h-full object-cover ${isCustomAvatar ? '' : 'scale-[1.22] object-[42%_30%]'}`} />
              </div>
              <div className="min-w-0">
                <h1 className="text-19 font-semibold text-[color:var(--text-primary)] truncate">{greeting.headline}</h1>
                <p className="text-xs text-[color:var(--text-secondary)] mt-0.5 truncate">{greeting.subtitle}</p>
              </div>
            </button>
            <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] divide-y divide-[color:var(--border-hairline)]">
              <button type="button" onClick={toggleDark} className="w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)]">
                <span className="flex items-center gap-3">{isDark ? <Sun className="w-4 h-4 text-[#F59E0B]" /> : <Moon className="w-4 h-4 text-[color:var(--accent)]" />}<span>{isDark ? t('app.theme.toLight') : t('app.theme.toDark')}</span></span>
                <span className="text-xs text-[color:var(--text-muted)]">{isDark ? t('app.theme.dark') : t('app.theme.light')}</span>
              </button>
            </div>
            {customLists.length > 0 && <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] p-4 space-y-2.5">
              <div className="text-xs font-semibold text-[color:var(--text-secondary)]">{t('app.lists.custom')}</div>
              {customLists.map((list) => <button key={list.id} type="button" onClick={() => { setActiveList(list.id); setActiveTab('tasks'); }}
                className="w-full py-2 flex items-center justify-between text-sm text-[color:var(--text-primary)]">
                <span className="flex items-center gap-2.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: list.color }} />{list.name}</span>
                <span className="text-xs text-[color:var(--text-muted)] tabular-nums">{tasks.filter((task) => task.listId === list.id && !task.completed).length}</span>
              </button>)}
            </div>}
            <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] divide-y divide-[color:var(--border-hairline)]">
              {moreItems.map(({ id, labelKey, icon: Icon }) => (
                <button key={id} type="button" onClick={() => setActiveTab(id)} className="w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)]">
                  <span className="flex items-center gap-3"><Icon className="w-4 h-4 text-[color:var(--accent)]" />{t(labelKey)}</span>
                  {id === 'settings' && <span className="text-xs text-[color:var(--text-muted)]">{syncStatus}</span>}
                </button>
              ))}
            </div>
          </div>
        ) : workspaceView}
      </main>
      <button type="button" onClick={() => requestTask()} aria-label={t('app.nav.quickTask')}
        tabIndex={activeTab === 'tasks' || activeTab === 'filters' ? -1 : undefined}
        className={`${activeTab === 'tasks' || activeTab === 'filters' ? 'invisible pointer-events-none ' : ''}absolute right-4 bottom-[calc(4.7rem+env(safe-area-inset-bottom))] z-20 w-11 h-11 rounded-2xl bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform`}>
        <Plus className="w-5 h-5" />
      </button>
      <nav aria-label={t('app.nav.mobile')} className="absolute bottom-0 left-0 right-0 h-[calc(3.75rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] z-20 bg-[color:color-mix(in_srgb,var(--surface)_92%,transparent)] backdrop-blur-md border-t border-[color:var(--border-hairline)] grid items-center px-1" style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, minmax(0, 1fr))` }}>
        {mobileItems.map(({ id, label, icon: Icon }) => {
          const active = !mobileMoreOpen && activeTab === id;
          return <button key={id} type="button" aria-current={active ? 'page' : undefined} onClick={() => setActiveTab(id)}
            className={`flex flex-col items-center justify-center h-full gap-1 active:scale-[0.97] transition-all ${active ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'}`}>
            <Icon className="w-[calc(19*var(--u))] h-[calc(19*var(--u))]" /><span className="text-11 font-medium whitespace-nowrap">{label}</span>
          </button>;
        })}
        <button type="button" onClick={openMore} aria-expanded={mobileMoreOpen} className={`flex flex-col items-center justify-center h-full gap-1 active:scale-[0.97] transition-all ${isMoreTabActive ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'}`}>
          <MoreHorizontal className="w-[calc(19*var(--u))] h-[calc(19*var(--u))]" /><span className="text-11 font-medium whitespace-nowrap">{t('app.nav.more')}</span>
        </button>
      </nav>
    </div>
  );

  const desktopView = (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* 1. Left Slim Icon Rail */}
          <aside className="w-[62px] min-w-[62px] max-w-[62px] shrink-0 bg-[color:var(--sidebar)] border-r border-[color:var(--border-hairline)] flex flex-col items-center py-[18px] justify-between select-none">
            <div className="flex flex-col items-center gap-[18px] w-full">
              {/* User Profile Avatar with Quick Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setDraftUserName(userName);
                    setProfileMenuOpen((v) => !v);
                  }}
                  title={t('app.profile.edit', { name: userName })}
                  aria-label={t('app.profile.open')}
                  className="relative w-[40px] h-[40px] shrink-0 rounded-full overflow-hidden ring-1 ring-[#DDDEE3] dark:ring-[#2E3036] shadow-xs hover:ring-[color:var(--accent)] transition-all"
                >
                  <img
                    src={userAvatar}
                    alt={userName}
                    className={`w-full h-full object-cover ${
                      isCustomAvatar ? '' : 'scale-[1.22] object-[42%_30%]'
                    }`}
                  />
                </button>

                {profileMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" {...profileBackdrop} />
                    <div className="absolute left-[52px] top-0 z-50 w-64 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-xl p-4 space-y-3.5 animate-fade-in">
                      <div className="flex items-center gap-3">
                        <div className="relative w-12 h-12 rounded-full overflow-hidden ring-1 ring-[color:var(--border-hairline)] shrink-0">
                          <img
                            src={userAvatar}
                            alt={userName}
                            className={`w-full h-full object-cover ${
                              isCustomAvatar ? '' : 'scale-[1.22] object-[42%_30%]'
                            }`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[color:var(--text-primary)] truncate">
                            {greeting.headline}
                          </div>
                          <div className="text-11 text-[color:var(--text-secondary)] truncate mt-0.5">
                            {greeting.subtitle}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-xs text-[#585C66] dark:text-[#B4B8C2] hover:border-[color:var(--accent)] cursor-pointer transition-colors">
                          <Camera className="w-3.5 h-3.5" />
                          <span>{t('app.profile.changeAvatar')}</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleAvatarUpload}
                            className="hidden"
                          />
                        </label>
                        {isCustomAvatar && (
                          <button
                            type="button"
                            onClick={handleResetAvatar}
                            title={t('app.profile.resetAvatar')}
                            className="px-2.5 py-1.5 rounded-xl border border-[color:var(--border-hairline)] text-xs text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <form onSubmit={handleSaveUserName} className="space-y-2 pt-1 border-t border-[color:var(--border-hairline)]">
                        <label className="block text-11 text-[color:var(--text-secondary)]">
                          {t('app.profile.displayName')}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draftUserName}
                            onChange={(e) => setDraftUserName(e.target.value)}
                            maxLength={12}
                            placeholder={t('app.profile.namePlaceholder')}
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-xs text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--accent)]"
                          />
                          <button
                            type="submit"
                            className="px-2.5 py-1.5 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium inline-flex items-center gap-1 hover:opacity-95 shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </form>
                    </div>
                  </>
                )}
              </div>

              {/* Main Navigation Icons */}
              <nav aria-label={t('app.nav.main')} className="flex flex-col items-center gap-[8px] w-full">
                {railNav.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      title={t(item.labelKey)}
                      aria-label={t(item.labelKey)}
                      aria-current={active ? 'page' : undefined} className={`relative w-[44px] h-[44px] shrink-0 rounded-[12px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--accent)] active:scale-[0.97] transition-all ${
                        active
                          ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-xs'
                          : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[#F5F6F8]/60 dark:hover:bg-[#17181B]/60'
                      }`}
                    >
                      <Icon className="w-[24px] h-[24px]" />
                      {item.id === 'focus' && isFocusRunning && (
                        <span className="absolute top-[6px] right-[6px] w-[7px] h-[7px] rounded-full bg-[#2DBE60]" />
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Bottom Collapse Sidebar Toggle */}
            <div className="flex flex-col items-center gap-[8px]">
              {isTaskWorkspace && (<button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title={sidebarOpen ? t('app.sidebar.collapse') : t('app.sidebar.expand')}
                aria-label={sidebarOpen ? t('app.sidebar.collapse') : t('app.sidebar.expand')}
                className="relative w-[44px] h-[44px] shrink-0 rounded-[12px] flex items-center justify-center text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] before:absolute before:inset-[3px] before:rounded-[10px] before:transition-colors hover:before:bg-[#F5F6F8]/60 dark:hover:before:bg-[#17181B]/60 [&>svg]:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--accent)] active:scale-[0.97] transition-all"
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="w-[20px] h-[20px]" />
                ) : (
                  <PanelLeftOpen className="w-[20px] h-[20px]" />
                )}
              </button>)}
            </div>
          </aside>

          {/* 2. Collapsible Lists / Filters Sidebar */}
          {sidebarOpen && isTaskWorkspace && (
            <aside aria-label={t('app.nav.taskLists')} className="w-[264px] max-lg:w-[204px] shrink-0 bg-[color:var(--sidebar)] border-r border-[color:var(--border-hairline)] flex flex-col justify-between py-4 px-3.5 select-none overflow-y-auto overflow-x-hidden overscroll-y-contain">
              <div className="space-y-6">
                {/* Sidebar Header with Time-Aware Greeting, Light/Dark Toggle & Sleep Mode Pill Button */}
                <div className="space-y-3 px-1">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftUserName(userName);
                        setProfileMenuOpen(true);
                      }}
                      title={t('app.profile.editDisplayName')}
                      className="text-left min-w-0 group"
                    >
                      <div className="text-15 font-semibold tracking-tight text-[color:var(--text-primary)] truncate group-hover:text-[color:var(--accent)] transition-colors">
                        {greeting.headline}
                      </div>
                      <div className="text-11 text-[#8C8880] dark:text-[#8E8A82] truncate mt-0.5">
                        {greeting.subtitle}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleDark()}
                      title={isDark ? t('app.theme.toLight') : t('app.theme.toDark')}
                      aria-label={isDark ? t('app.theme.toLight') : t('app.theme.toDark')}
                      className="p-1.5 rounded-lg text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface)] transition-colors shrink-0"
                    >
                      {isDark ? (
                        <Sun className="w-4 h-4 text-[#F59E0B]" />
                      ) : (
                        <Moon className="w-4 h-4" />
                      )}
                    </button>
                  </div>                </div>

                {/* Smart Lists */}
                <div className="space-y-0.5">
                  <div className="px-2.5 pb-1.5 text-11 font-medium text-[color:var(--text-muted)]">
                    {t('app.lists.smart')}
                  </div>
                  {(
                    [
                      {
                        id: 'today' as const,
                        label: t('app.lists.today'),
                        icon: SunMedium,
                        count: todayCount,
                        subHint: undefined,
                      },
                      {
                        id: 'next7' as const,
                        label: t('app.lists.next7'),
                        icon: CalendarDays,
                        count: next7Count,
                        subHint: undefined,
                      },
                      {
                        id: 'inbox' as const,
                        label: t('app.lists.inbox'),
                        icon: Inbox,
                        count: inboxCount,
                        subHint: undefined,
                      },
                      {
                        id: 'filter' as const,
                        label: t('app.lists.filter'),
                        icon: Filter,
                        count: openTasks.filter((t) => t.priority === 'high').length,
                        subHint: undefined,
                      },
                      ...filters.map((filter) => ({
                        id: filter.id, label: filter.name, icon: Filter,
                        count: records.filter((record) => record.status === 'todo' && matchSmartFilter(record, filter.query, today)).length,
                        subHint: undefined,
                      })),
                      { id: 'abandoned', label: t('app.lists.abandoned'), icon: Ban, count: abandonedCount, subHint: undefined },
                    ]
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === 'tasks' && activeList === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveList(item.id);
                          setActiveTab('tasks');
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-13-5 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors ${
                          active
                            ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] font-medium shadow-xs'
                            : 'text-[#585C66] dark:text-[#B4B0A8] hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active
                                ? 'text-[color:var(--accent)]'
                                : 'text-[#8C8880] dark:text-[#7D7A73]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                          {item.subHint && (
                            <span className="text-10-5 text-[color:var(--accent)] font-normal shrink-0">
                              {item.subHint}
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-[color:var(--text-muted)] tabular-nums ml-2 shrink-0">
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Custom Lists with Morandi Color Dots */}
                <div className="space-y-0.5">
                  <div className="px-2.5 pb-1.5 flex items-center justify-between text-11 font-medium text-[color:var(--text-muted)]">
                    <span>{t('app.lists.my')}</span>
                    <button type="button" onClick={() => setProjectDialog({})} title={t('app.lists.add')} aria-label={t('app.lists.add')}
                      className="p-0.5 rounded-md hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320] hover:text-[color:var(--text-primary)] transition-colors">
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {shownProjects.map((list) => {
                    const count = openTasks.filter((t) => t.listId === list.id).length;
                    const active = activeTab === 'tasks' && activeList === list.id;

                    return (
                      <div key={list.id} ref={sidebarFlip.ref(`p:${list.id}`)} className={`group relative rounded-xl transition-[opacity,scale,box-shadow,background-color] duration-150 ${dropHighlight('project', list.id)}`}
                        {...dragProps('project', list.id, baseProjectIds, commitProjectOrder)}
                        onContextMenu={(event) => { event.preventDefault(); setProjectMenu({ id: list.id, x: event.clientX, y: event.clientY }); }}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveList(list.id);
                          setActiveTab('tasks');
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-13-5 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors ${
                          active
                            ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] font-medium shadow-xs'
                            : 'text-[#585C66] dark:text-[#B4B0A8] hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: list.color }}
                          />
                          <span className="truncate">{list.name}</span>
                        </span>
                        <span className="text-xs text-[color:var(--text-muted)] tabular-nums ml-2 shrink-0 group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">
                          {count}
                        </span>
                      </button>
                      <button type="button" aria-label={t('app.lists.manage', { name: list.name })} aria-haspopup="menu"
                        onClick={(event) => { event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); setProjectMenu({ id: list.id, x: rect.left, y: rect.bottom + 4 }); }}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[color:var(--text-secondary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#ECEEF1] dark:hover:bg-[#212226] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-all">
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                      </div>
                    );
                  })}
                </div>

                {/* Tags */}
                <div className="space-y-0.5">
                  <div className="px-2.5 pb-1.5 flex items-center justify-between text-11 font-medium text-[color:var(--text-muted)]">
                    <span>{t('app.tags.title')}</span>
                    <button type="button" onClick={() => setTagDialogOpen(true)} title={t('app.tags.add')} aria-label={t('app.tags.add')}
                      className="p-0.5 rounded-md hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320] hover:text-[color:var(--text-primary)] transition-colors">
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {shownTags.map((tag) => {
                    const active = activeTab === 'tasks' && activeTagLabel === tag.label;
                    return (
                      <div key={tag.id} ref={sidebarFlip.ref(`t:${tag.id}`)} className={`group relative rounded-xl transition-[opacity,scale,box-shadow,background-color] duration-150 ${dropHighlight('tag', tag.id)}`}
                        {...dragProps('tag', tag.id, baseTagIds, commitTagOrder)}
                        onContextMenu={(event) => { event.preventDefault(); setTagMenu({ id: tag.id, x: event.clientX, y: event.clientY }); }}>
                      <button
                        type="button"
                        onClick={() => { setActiveList(`tag:${tag.label}`); setActiveTab('tasks'); }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-13-5 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors ${
                          active
                            ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] font-medium shadow-xs'
                            : 'text-[#585C66] dark:text-[#B4B0A8] hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color ?? '#8F959E' }} />
                          <span className="truncate">{tag.label.replace(/^#/, '')}</span>
                        </span>
                        <span className="text-xs text-[color:var(--text-muted)] tabular-nums ml-2 shrink-0 group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">{tag.count}</span>
                      </button>
                      <button type="button" aria-label={t('app.tags.manage', { name: tag.label.replace(/^#/, '') })} aria-haspopup="menu"
                        onClick={(event) => { event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); setTagMenu({ id: tag.id, x: rect.left, y: rect.bottom + 4 }); }}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[color:var(--text-secondary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#ECEEF1] dark:hover:bg-[#212226] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-all">
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Subtle Lunar Date Footer Card inside Sidebar */}
              <div className="mt-6 pt-3.5 border-t border-[color:var(--border-hairline)] px-2 flex items-center justify-between text-11-5 text-[color:var(--text-secondary)]">
                <div>
                  <div className="font-medium text-[color:var(--text-primary)] dark:text-[#E2E0D8] tabular-nums">
                    {formatDay(now)}
                  </div>
                  <div className="text-11 text-[color:var(--text-muted)] mt-0.5">
                    {lunarDay(now)} · {syncStatus}
                  </div>
                </div>
              </div>
            </aside>
          )}

          <main id="workspace" tabIndex={-1} className="flex-1 flex min-w-0 min-h-0 h-full overflow-hidden">
            {workspaceView}
          </main>
        </div>
  );
  return (
    <div className={`${inDemoShell ? 'min-h-0 flex-1' : 'h-dvh md:h-screen'} w-full overflow-hidden flex flex-col bg-[color:var(--canvas)] text-[color:var(--text-primary)] transition-colors duration-200`}>
      <a href="#workspace" onClick={(event) => { event.preventDefault(); document.getElementById('workspace')?.focus(); }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:rounded-xl focus:bg-white focus:p-2 focus:text-[color:var(--text-primary)]">{t('app.nav.skip')}</a>
      {announcements.length > 0 && <div className={`shrink-0 px-3 pt-2 ${isMobile && !inDemoShell ? 'pt-[max(0.5rem,env(safe-area-inset-top))]' : ''}`}><AnnouncementBanner announcements={announcements} /></div>}
      {isMobile ? mobileView : desktopView}
      {isMobile && <MobileNavDrawer open={mobileDrawerOpen} onClose={() => setMobileDrawerOpen(false)}
        userName={userName} avatarUrl={userAvatar} avatarCustom={isCustomAvatar} onOpenSettings={() => setActiveTab('settings')}
        smartItems={[
          { id: 'today', label: t('app.lists.today'), icon: SunMedium, count: todayCount },
          { id: 'next7', label: t('app.lists.next7'), icon: CalendarDays, count: next7Count },
          { id: 'inbox', label: t('app.lists.inbox'), icon: Inbox, count: inboxCount },
          { id: 'filter', label: t('app.lists.filter'), icon: Filter, count: openTasks.filter((task) => task.priority === 'high').length },
          ...filters.map((filter) => ({ id: filter.id, label: filter.name, icon: Filter,
            count: records.filter((record) => record.status === 'todo' && matchSmartFilter(record, filter.query, today)).length })),
        ]}
        tags={tagItems}
        projects={customLists.map((list) => ({ id: list.id, name: list.name, color: list.color, count: openTasks.filter((task) => task.listId === list.id).length }))}
        abandonedCount={abandonedCount} activeList={activeList} activeTagLabel={activeTab === 'tasks' ? activeTagLabel : undefined}
        onSelectList={(id) => { setActiveList(id); setActiveTab('tasks'); }}
        onAddTag={() => setTagDialogOpen(true)} onAddProject={() => setProjectDialog({})} />}
      <AddTagDialog open={tagDialogOpen} onClose={() => setTagDialogOpen(false)}
        onSave={async (name, color) => { const id = await data.upsertTag(name, color); void id; }} />
      <AddTagDialog open={Boolean(editingTag)} onClose={() => setEditingTagId(null)}
        initial={editingTag ? { name: tagLabel(editingTag.name), color: editingTag.colorHex } : undefined}
        onSave={async (name, color) => {
          if (!editingTag) return;
          await data.upsertTag(name, color, editingTag.id);
          if (activeList === `tag:${tagLabel(editingTag.name)}`) setActiveList(`tag:${tagLabel(name)}`);
        }} />
      <ProjectFormDialog open={projectDialog !== null} key={projectDialog?.id ?? 'new'} onClose={() => setProjectDialog(null)}
        initial={editingProject ? { ...editingProject, color: editingProject.colorHex } : undefined}
        folders={isDemoMode() ? data.projects.filter((project) => project.isFolder && !excludedFolderIds?.has(project.id)) : undefined}
        onSave={async (name, color, placement) => {
          const id = await data.upsertProject(name, color, editingProject?.id, placement);
          if (!editingProject) { setActiveList(id); setActiveTab('tasks'); }
        }} />
      {projectMenu && <>
        <div className="fixed inset-0 z-[60]" aria-hidden="true" {...projectBackdrop} onContextMenu={(event) => { event.preventDefault(); setProjectMenu(null); }} />
        <div role="menu" className="fixed z-[61] min-w-[132px] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-lg"
          style={{ left: Math.max(8, Math.min(projectMenu.x, window.innerWidth - 148)), top: Math.max(8, Math.min(projectMenu.y, window.innerHeight - 96)) }}>
          <button type="button" role="menuitem" onClick={() => { setProjectDialog({ id: projectMenu.id }); setProjectMenu(null); }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">
            <Pencil className="w-3.5 h-3.5" />{t('app.lists.edit')}
          </button>
          <button type="button" role="menuitem" onClick={() => { requestDeleteProject(projectMenu.id); setProjectMenu(null); }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--priority-high)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">
            <Trash2 className="w-3.5 h-3.5" />{t('app.lists.delete')}
          </button>
        </div>
      </>}
      <HalfSheet open={deletingProject !== null} onDismiss={() => setDeletingProject(null)} title={t('app.lists.delete')} placement="bottom">
        {deletingProject && <div className="px-5 pt-2 pb-5 space-y-4">
          <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{t('app.lists.delete')}</h2>
          <p className="text-13 leading-relaxed text-[#585C66] dark:text-[#B4B0A8]">{t('app.lists.deleteDescription', { name: deletingProject.name, count: deletingProject.count })}</p>
          <div className="flex justify-end gap-2">
            <button type="button" data-sheet-autofocus onClick={() => setDeletingProject(null)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">{t('app.cancel')}</button>
            <button type="button"
              onClick={() => {
                const target = deletingProject;
                void data.deleteProject(target.id).then(() => {
                  if (activeList === target.id) setActiveList('inbox');
                  setDeletingProject(null);
                }).catch(report);
              }}
              className="px-3.5 py-1.5 rounded-lg bg-[color:var(--priority-high)] text-white text-xs font-medium hover:opacity-90 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--priority-high)_40%,transparent)] active:scale-[0.97] transition-all">{t('app.confirmDelete')}</button>
          </div>
        </div>}
      </HalfSheet>
      {tagMenu && <>
        <div className="fixed inset-0 z-[60]" aria-hidden="true" {...tagBackdrop} onContextMenu={(event) => { event.preventDefault(); setTagMenu(null); }} />
        <div role="menu" className="fixed z-[61] min-w-[132px] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-lg"
          style={{ left: Math.max(8, Math.min(tagMenu.x, window.innerWidth - 148)), top: Math.max(8, Math.min(tagMenu.y, window.innerHeight - 96)) }}>
          <button type="button" role="menuitem" onClick={() => { setEditingTagId(tagMenu.id); setTagMenu(null); }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">
            <Pencil className="w-3.5 h-3.5" />{t('app.tags.edit')}
          </button>
          <button type="button" role="menuitem" onClick={() => { requestDeleteTag(tagMenu.id); setTagMenu(null); }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--priority-high)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">
            <Trash2 className="w-3.5 h-3.5" />{t('app.tags.delete')}
          </button>
        </div>
      </>}
      <HalfSheet open={deletingTag !== null} onDismiss={() => setDeletingTag(null)} title={t('app.tags.delete')} placement="bottom">
        {deletingTag && <div className="px-5 pt-2 pb-5 space-y-4">
          <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{t('app.tags.delete')}</h2>
          <p className="text-13 leading-relaxed text-[#585C66] dark:text-[#B4B0A8]">{t('app.tags.deleteDescription', { name: deletingTag.label.replace(/^#+/, ''), count: deletingTag.count })}</p>
          <div className="flex justify-end gap-2">
            <button type="button" data-sheet-autofocus onClick={() => setDeletingTag(null)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors">{t('app.cancel')}</button>
            <button type="button"
              onClick={() => {
                const target = deletingTag;
                void data.deleteTag(target.id).then(() => {
                  if (activeList === `tag:${target.label}`) setActiveList('today');
                  setDeletingTag(null);
                }).catch(report);
              }}
              className="px-3.5 py-1.5 rounded-lg bg-[color:var(--priority-high)] text-white text-xs font-medium hover:opacity-90 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--priority-high)_40%,transparent)] active:scale-[0.97] transition-all">{t('app.confirmDelete')}</button>
          </div>
        </div>}
      </HalfSheet>
      {data.notice && <div role="alert" className="fixed z-[75] top-3 right-4 max-w-[calc(100%-2rem)] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3 py-2 text-xs text-[color:var(--priority-high)] shadow-sm flex items-center gap-2">
        <span className="min-w-0 break-words line-clamp-2">{data.notice}</span><button type="button" aria-label={t('app.notice.dismiss')} className="shrink-0" onClick={() => data.setNotice('')}><X className="w-4 h-4" /></button>
      </div>}
      {updateToast && <div role="status" className={`fixed z-[75] right-4 max-w-[calc(100%-2rem)] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3.5 py-2 text-xs text-[color:var(--text-primary)] shadow-[var(--card-shadow)] animate-fade-in ${isMobile ? 'bottom-52' : 'bottom-44'}`}>{updateToast}</div>}
      {update && <div role="dialog" aria-label={t('app.update.available')} className={`fixed z-[70] right-4 w-[min(22rem,calc(100%-2rem))] rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-4 shadow-[var(--card-shadow)] animate-fade-in ${isMobile ? 'bottom-20' : 'bottom-5'}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[color:var(--text-primary)]">{t('app.update.availableVersion', { version: update.version.replace(/^v/i, '') })}</div>
            {update.notes && <p className="mt-1 text-xs leading-relaxed text-[color:var(--text-secondary)] whitespace-pre-line line-clamp-4">{update.notes}</p>}
          </div>
          <button type="button" aria-label={t('app.close')} className="shrink-0 p-0.5 rounded-md text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] transition-colors" onClick={() => { dismissUpdate(update.version); setUpdate(null); }}><X className="w-4 h-4" /></button>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button type="button" className="px-3.5 py-1.5 rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 active:scale-[0.97] transition-all disabled:opacity-40 disabled:cursor-not-allowed" disabled={updateBusy} onClick={() => void installUpdate()}>{updateBusy ? t('app.update.installing') : t('app.update.download')}</button>
          <button type="button" className="px-3.5 py-1.5 rounded-lg border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] active:scale-[0.97] transition-all" onClick={() => { dismissUpdate(update.version); setUpdate(null); }}>{t('app.update.later')}</button>
        </div>
      </div>}
      <VersionHintBanner bottomClass={isMobile ? 'bottom-20' : 'bottom-5'} />
      <AnimatePresence>{focus.active && (activeTab !== 'focus' || mobileMoreOpen) && <FloatingFocusPill key={focus.active.id} session={focus.active} onReturn={() => setActiveTab('focus')} />}</AnimatePresence>
      {!isTauri() && <ReminderLayer onFocus={(taskId) => {
        startFocus(taskId);
        if (!focus.active) focus.start('pomodoro', preferences.defaultPomodoroMin, taskId);
      }} />}
    </div>
  );
}

export default function App({ inDemoShell = false }: { inDemoShell?: boolean }) {
  const authenticated = useSyncExternalStore(subscribeSession, getAuthenticated, () => '');
  const userId = useUserId();
  const oidc = useOidcCallback();
  const revoked = useSyncExternalStore(subscribeRevocationNotice, hasRevocationNotice, () => false);
  useEffect(() => startNativeWorkspace(userId), [authenticated, userId]);
  const content = authenticated ? <>
    <Workspace key={authenticated} inDemoShell={inDemoShell} />
    {oidc.error && <div className="fixed right-4 top-4 z-[75] max-w-sm rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-3 shadow-sm">
      <OidcCallbackFeedback error={oidc.error} />
    </div>}
  </> : <AuthView oidcError={oidc.error} oidcPending={oidc.pending} />;
  const appContent = <>
    {content}
    {revoked && <div role="alert" className="fixed inset-x-4 top-4 z-[100] mx-auto max-w-xl rounded-xl border border-[color:var(--priority-high)] bg-[color:var(--surface)] px-4 py-3 text-sm text-[color:var(--priority-high)] shadow-lg">{t('auth.sessionRevoked')}</div>}
  </>;
  return inDemoShell ? appContent : <ThemeProvider>{appContent}</ThemeProvider>;
}

let sessionUpdateChecked = false;
