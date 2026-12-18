use std::{
    fs,
    path::PathBuf,
    sync::{atomic::{AtomicBool, Ordering}, Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_notification::{Action, ActionType, NotificationExt};
use tauri_plugin_updater::{UpdaterExt, Update};
use url::Url;

const WIDGET_LABEL: &str = "desktop-widget";
const MAIN_LABEL: &str = "main";
const REMINDER_LABEL: &str = "desktop-reminder";
const REMINDER_URL: &str = "reminder.html";
const REMINDER_CARD_WIDTH: f64 = 396.0;
// Estimated card height in CSS px before the frontend measures the stack.
const REMINDER_CARD_HEIGHT: f64 = 172.0;
const REMINDER_CARD_GAP: f64 = 12.0;
const REMINDER_PADDING_Y: f64 = 24.0;
const REMINDER_BADGE_HEIGHT: f64 = 24.0;
const REMINDER_MARGIN: f64 = 16.0;
const REMINDER_MAX_CARDS: usize = 3;
const REMINDER_FALLBACK_TASKBAR: f64 = 48.0;
const WIDGET_OPACITY_KEY: &str = "--widget-opacity";

struct DesktopLocale(AtomicBool);

fn desktop_is_zh<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<DesktopLocale>().0.load(Ordering::Relaxed)
}

fn desktop_text(is_zh: bool, zh: &'static str, en: &'static str) -> &'static str {
    if is_zh { zh } else { en }
}

#[tauri::command(async)]
fn set_desktop_locale(app: AppHandle, locale: String) -> Result<(), String> {
    let is_zh = locale == "zh-CN";
    app.state::<DesktopLocale>().0.store(is_zh, Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id("dailyos-tray") {
        let menu = desktop_tray_menu(&app, is_zh).map_err(|error| error.to_string())?;
        tray.set_menu(Some(menu)).map_err(|error| error.to_string())?;
    }
    for (label, title) in [
        (MAIN_LABEL, desktop_text(is_zh, "日序 · DailyOS", "DailyOS")),
        (WIDGET_LABEL, desktop_text(is_zh, "DailyOS 桌面小组件", "DailyOS Desktop Widget")),
        (REMINDER_LABEL, desktop_text(is_zh, "DailyOS 提醒", "DailyOS Reminders")),
    ] {
        if let Some(window) = app.get_webview_window(label) {
            window.set_title(title).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct WidgetSettings {
    visible: bool,
    opacity: f64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderCardPayload {
    id: String,
    task_id: String,
    title: String,
    body: String,
    due_at: Option<String>,
    timing: Option<ReminderTiming>,
}

#[derive(Default)]
struct ReminderStack {
    cards: Vec<ReminderCardPayload>,
    height_css: Option<f64>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderTiming {
    start_at: String,
    end_at: Option<String>,
    is_all_day: bool,
    timezone: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MainWindowState {
    minimized: bool,
    focused: bool,
    visible: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderCardGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
    card_width: f64,
    margin: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
struct DesktopState {
    widget_pinned: bool,
    widget_opacity: f64,
    widget_position: Option<(i32, i32)>,
    widget_size: Option<(u32, u32)>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            widget_pinned: false,
            widget_opacity: 0.86,
            widget_position: None,
            widget_size: None,
        }
    }
}

fn state_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let directory = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("desktop-state.json"))
}

fn load_state<R: Runtime>(app: &AppHandle<R>) -> DesktopState {
    if let Some(state) = app.try_state::<Mutex<DesktopState>>() {
        return state.lock().map(|state| state.clone()).unwrap_or_default();
    }
    state_path(app)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|contents| serde_json::from_slice(&contents).ok())
        .unwrap_or_default()
}

fn save_state<R: Runtime>(app: &AppHandle<R>, state: &DesktopState) -> Result<(), String> {
    let path = state_path(app)?;
    let contents = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
    fs::write(path, contents).map_err(|error| error.to_string())
}

fn update_saved_state<R: Runtime>(
    app: &AppHandle<R>,
    update: impl FnOnce(&mut DesktopState),
) -> Result<DesktopState, String> {
    let managed_state = app
        .try_state::<Mutex<DesktopState>>()
        .ok_or_else(|| "桌面状态尚未初始化".to_string())?;
    let mut state = managed_state
        .lock()
        .map_err(|_| "桌面状态不可用".to_string())?;
    update(&mut state);
    save_state(app, &state)?;
    Ok(state.clone())
}

fn widget_window<R: Runtime>(app: &AppHandle<R>) -> Result<WebviewWindow<R>, String> {
    app.get_webview_window(WIDGET_LABEL)
        .ok_or_else(|| "桌面小组件窗口不可用".to_string())
}

fn apply_opacity<R: Runtime>(window: &WebviewWindow<R>, opacity: f64) -> Result<(), String> {
    let opacity = opacity.clamp(0.35, 1.0);
    let script = format!(
        "document.documentElement.style.setProperty('{}', '{}')",
        WIDGET_OPACITY_KEY, opacity
    );
    window.eval(&script).map_err(|error| error.to_string())
}

fn restore_widget_state<R: Runtime>(app: &AppHandle<R>) {
    let state = load_state(app);
    let Ok(window) = widget_window(app) else {
        return;
    };

    if let Some((x, y)) = state.widget_position {
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    if let Some((width, height)) = state.widget_size {
        let width = width.max(300);
        let height = height.max(360);
        let _ = window.set_size(tauri::PhysicalSize::new(width, height));
    }
    let _ = apply_opacity(&window, state.widget_opacity);
    let _ = window.set_always_on_bottom(!state.widget_pinned);
    let _ = window.set_always_on_top(state.widget_pinned);
}

fn save_widget_geometry<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let Ok(position) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let _ = update_saved_state(app, |state| {
        state.widget_position = Some((position.x, position.y));
        state.widget_size = Some((size.width, size.height));
    });
}

#[tauri::command]
fn toggle_desktop_widget(app: AppHandle) -> Result<bool, String> {
    let window = widget_window(&app)?;
    if window.is_visible().map_err(|error| error.to_string())? {
        window.hide().map_err(|error| error.to_string())?;
        Ok(false)
    } else {
        window.show().map_err(|error| error.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn get_desktop_widget(app: AppHandle) -> Result<WidgetSettings, String> {
    let visible = widget_window(&app)?.is_visible().map_err(|error| error.to_string())?;
    Ok(WidgetSettings { visible, opacity: load_state(&app).widget_opacity })
}

#[tauri::command]
fn notify_desktop_widget(app: AppHandle, focus_status: String) -> Result<(), String> {
    widget_window(&app)?
        .emit("dailyos://widget-update", focus_status)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn get_launch_at_login(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if enabled { launcher.enable() } else { launcher.disable() }
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_widget_opacity(app: AppHandle, opacity: f64) -> Result<(), String> {
    if !opacity.is_finite() {
        return Err("透明度必须是有限数值".to_string());
    }
    let opacity = opacity.clamp(0.35, 1.0);
    let window = widget_window(&app)?;
    apply_opacity(&window, opacity)?;
    update_saved_state(&app, |state| state.widget_opacity = opacity)?;
    window.emit("dailyos://widget-opacity", opacity).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_widget_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
    let window = widget_window(&app)?;
    window
        .set_always_on_bottom(!pinned)
        .map_err(|error| error.to_string())?;
    window
        .set_always_on_top(pinned)
        .map_err(|error| error.to_string())?;
    update_saved_state(&app, |state| state.widget_pinned = pinned)?;
    Ok(())
}

#[tauri::command]
fn get_widget_pinned(app: AppHandle) -> bool {
    load_state(&app).widget_pinned
}

#[tauri::command]
fn show_main_window(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "DailyOS 主窗口不可用".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
fn show_native_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn show_task_reminder(app: AppHandle, task_id: String, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .extra("taskId", task_id)
        .action_type_id(desktop_text(desktop_is_zh(&app), "task-reminder-zh", "task-reminder-en"))
        .show()
        .map_err(|error| error.to_string())
}

fn reminder_monitor<R: Runtime>(app: &AppHandle<R>) -> Option<Monitor> {
    app.get_webview_window(MAIN_LABEL)
        .and_then(|window| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
}

/// Synthetic work-area rectangle in physical pixels; keeps the geometry math testable without a live Monitor.
#[derive(Debug, Clone, Copy)]
struct ReminderWorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    reserve_fallback_taskbar: bool,
}

/// CSS-px window height for `visible` cards plus an optional overflow badge row.
fn reminder_window_height_css(visible: usize, overflow: bool) -> f64 {
    let cards = visible.min(REMINDER_MAX_CARDS).max(1);
    let gaps = cards.saturating_sub(1) as f64 * REMINDER_CARD_GAP;
    let badge = if overflow { REMINDER_BADGE_HEIGHT + REMINDER_CARD_GAP } else { 0.0 };
    REMINDER_PADDING_Y * 2.0 + cards as f64 * REMINDER_CARD_HEIGHT + gaps + badge
}

fn reminder_expected_height_css(card_count: usize) -> f64 {
    let visible = card_count.clamp(1, REMINDER_MAX_CARDS);
    let overflow = card_count > REMINDER_MAX_CARDS;
    reminder_window_height_css(visible, overflow)
}

fn reminder_work_area(monitor: &Monitor) -> ReminderWorkArea {
    let work_area = monitor.work_area();
    let reserve_fallback_taskbar = work_area.size.width == 0 || work_area.size.height == 0;
    let (position, size) = if reserve_fallback_taskbar {
        (monitor.position(), monitor.size())
    } else {
        (&work_area.position, &work_area.size)
    };
    ReminderWorkArea {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        reserve_fallback_taskbar,
    }
}

/// Anchor a `width_css × height_css` window to the bottom-right of the work area; returns physical position/size.
fn reminder_rect(
    work: &ReminderWorkArea,
    scale: f64,
    width_css: f64,
    height_css: f64,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let margin = (REMINDER_MARGIN * scale).round() as u32;
    let work_height = if work.reserve_fallback_taskbar {
        work.height
            .saturating_sub((REMINDER_FALLBACK_TASKBAR * scale).round() as u32)
    } else {
        work.height
    };
    let max_height = work_height.saturating_sub(margin.saturating_mul(2)).max(1);
    let size = PhysicalSize::new(
        (width_css * scale).round() as u32,
        ((height_css * scale).ceil() as u32).clamp(1, max_height),
    );
    let margin = i64::from(margin);
    let position = PhysicalPosition::new(
        (i64::from(work.x) + i64::from(work.width) - i64::from(size.width) - margin) as i32,
        (i64::from(work.y) + i64::from(work_height) - i64::from(size.height) - margin) as i32,
    );
    (position, size)
}

fn apply_reminder_geometry<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    height_css: f64,
) -> Result<(PhysicalPosition<i32>, PhysicalSize<u32>, f64), String> {
    let monitor = reminder_monitor(app).ok_or_else(|| "找不到提醒窗口的显示器".to_string())?;
    let work = reminder_work_area(&monitor);
    let scale = monitor.scale_factor();
    let (position, size) = reminder_rect(&work, scale, REMINDER_CARD_WIDTH, height_css);
    window
        .set_size(size)
        .map_err(|error| format!("无法调整提醒窗口尺寸：{error}"))?;
    window
        .set_position(position)
        .map_err(|error| format!("无法重贴提醒窗口位置：{error}"))?;
    Ok((position, size, scale))
}

fn ensure_reminder_window<R: Runtime>(
    app: &AppHandle<R>,
    card_count: usize,
) -> Result<WebviewWindow<R>, String> {
    let height_css = reminder_expected_height_css(card_count);
    if let Some(window) = app.get_webview_window(REMINDER_LABEL) {
        return Ok(window);
    }

    let window = WebviewWindowBuilder::new(app, REMINDER_LABEL, WebviewUrl::App(REMINDER_URL.into()))
        .title(desktop_text(desktop_is_zh(app), "DailyOS 提醒", "DailyOS Reminders"))
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .build()
        .map_err(|error| format!("无法创建提醒窗口：{error}"))?;

    if let Err(error) = apply_reminder_geometry(app, &window, height_css) {
        let _ = window.destroy();
        return Err(error);
    }

    window.on_window_event({
        let app = app.clone();
        let window = window.clone();
        move |event| {
            if matches!(event, WindowEvent::ScaleFactorChanged { .. }) {
                let app = app.clone();
                let window = window.clone();
                // Monitor queries in card commands can wait for the UI thread while holding
                // the card lock, so the scale event must return before we acquire that lock.
                tauri::async_runtime::spawn_blocking(move || {
                    if let Ok(stack) = reminder_stack(&app) {
                        let height_css = stack
                            .height_css
                            .unwrap_or_else(|| reminder_expected_height_css(stack.cards.len()));
                        let _ = apply_reminder_geometry(&app, &window, height_css);
                    }
                });
            }
        }
    });
    Ok(window)
}

fn reminder_stack<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<MutexGuard<'_, ReminderStack>, String> {
    app.state::<Mutex<ReminderStack>>()
        .inner()
        .lock()
        .map_err(|_| "桌面提醒状态不可用".to_string())
}

fn take_reminder_card(
    cards: &mut Vec<ReminderCardPayload>,
    id: &str,
    task_id: Option<&str>,
) -> Option<bool> {
    let index = cards
        .iter()
        .position(|card| card.id == id && task_id.map_or(true, |id| card.task_id == id))?;
    cards.remove(index);
    Some(cards.is_empty())
}

fn remove_reminder_card(
    app: &AppHandle,
    id: &str,
    task_id: Option<&str>,
) -> Result<bool, String> {
    // Serialize queue changes, their events and window visibility with show.
    let mut stack = reminder_stack(app)?;
    let Some(last_card) = take_reminder_card(&mut stack.cards, id, task_id) else {
        return Ok(false);
    };
    if last_card {
        stack.height_css = None;
    }
    if let Some(window) = app.get_webview_window(REMINDER_LABEL) {
        let dismiss = window
            .emit_to(
                REMINDER_LABEL,
                "dailyos://reminder-card-dismiss",
                serde_json::json!({ "id": id }),
            )
            .map_err(|error| format!("无法发送提醒移除事件：{error}"));
        // With survivors, the frontend measures the stack after its exit animation.
        if last_card {
            window
                .hide()
                .map_err(|error| format!("无法隐藏提醒窗口：{error}"))?;
        }
        dismiss?;
    }
    Ok(true)
}

#[tauri::command]
fn get_main_window_state(app: AppHandle) -> Result<MainWindowState, String> {
    let window = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "DailyOS 主窗口不可用".to_string())?;
    Ok(MainWindowState {
        minimized: window
            .is_minimized()
            .map_err(|error| format!("无法读取主窗口最小化状态：{error}"))?,
        focused: window
            .is_focused()
            .map_err(|error| format!("无法读取主窗口焦点状态：{error}"))?,
        visible: window
            .is_visible()
            .map_err(|error| format!("无法读取主窗口可见状态：{error}"))?,
    })
}

// Run card commands off the UI thread so WebView2 can create the window while cards are locked.
#[tauri::command(async)]
fn show_desktop_reminder_card(
    app: AppHandle,
    payload: ReminderCardPayload,
    fallback_body: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut stack = reminder_stack(&app)?;
    let window = match ensure_reminder_window(&app, stack.cards.len()) {
        Ok(window) => window,
        Err(reason) => {
            drop(stack);
            if let Some(body) = fallback_body {
                show_task_reminder(app, payload.task_id, payload.title, body)?;
            }
            return Ok(serde_json::json!({ "fallback": true, "reason": reason }));
        }
    };

    let height = if let Some(card) = stack.cards.iter_mut().find(|card| card.id == payload.id) {
        *card = payload.clone();
        stack
            .height_css
            .unwrap_or_else(|| reminder_expected_height_css(stack.cards.len()))
    } else {
        stack.cards.push(payload.clone());
        // Grow ahead of the upsert event when needed. Let the rendered stack
        // report its exact height once the new card is on screen.
        reminder_expected_height_css(stack.cards.len()).max(stack.height_css.unwrap_or(0.0))
    };
    // Resolve the monitor again on show, including moves between equal-DPI displays.
    match apply_reminder_geometry(&app, &window, height) {
        Ok(_) => stack.height_css = Some(height),
        Err(error) => eprintln!("{error}"),
    }
    window
        .emit_to(REMINDER_LABEL, "dailyos://reminder-card", payload)
        .map_err(|error| format!("无法发送桌面提醒：{error}"))?;
    window
        .show()
        .map_err(|error| format!("无法显示提醒窗口：{error}"))?;
    Ok(serde_json::json!({ "fallback": false }))
}

#[tauri::command(async)]
fn dismiss_desktop_reminder_card(app: AppHandle, id: String) -> Result<(), String> {
    remove_reminder_card(&app, &id, None)?;
    Ok(())
}

#[tauri::command]
fn get_reminder_card_geometry(app: AppHandle) -> Result<ReminderCardGeometry, String> {
    let monitor = reminder_monitor(&app).ok_or_else(|| "找不到提醒窗口的显示器".to_string())?;
    let (position, size) = reminder_rect(
        &reminder_work_area(&monitor),
        monitor.scale_factor(),
        REMINDER_CARD_WIDTH,
        reminder_expected_height_css(1),
    );
    Ok(ReminderCardGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale_factor: monitor.scale_factor(),
        card_width: REMINDER_CARD_WIDTH,
        margin: REMINDER_MARGIN,
    })
}

/// Resize the reminder window to the frontend-measured CSS-px height and re-anchor it bottom-right.
#[tauri::command(async)]
fn set_reminder_window_height(
    app: AppHandle,
    height: f64,
    card_count: usize,
) -> Result<Option<ReminderCardGeometry>, String> {
    let mut stack = reminder_stack(&app)?;
    if stack.cards.is_empty() || stack.cards.len() != card_count {
        return Ok(None);
    }
    let window = app
        .get_webview_window(REMINDER_LABEL)
        .ok_or_else(|| "提醒窗口不可用".to_string())?;
    let height = if height.is_finite() && height > 0.0 {
        height
    } else {
        reminder_expected_height_css(card_count)
    };
    let (position, size, scale) = apply_reminder_geometry(&app, &window, height)?;
    stack.height_css = Some(height);
    Ok(Some(ReminderCardGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale_factor: scale,
        card_width: REMINDER_CARD_WIDTH,
        margin: REMINDER_MARGIN,
    }))
}

#[tauri::command(async)]
fn list_desktop_reminder_cards(app: AppHandle) -> Result<Vec<ReminderCardPayload>, String> {
    Ok(reminder_stack(&app)?.cards.clone())
}

#[tauri::command(async)]
fn reminder_card_action(
    app: AppHandle,
    card_id: String,
    task_id: String,
    action: String,
) -> Result<(), String> {
    if !matches!(action.as_str(), "complete" | "snooze" | "open") {
        return Err("不支持的桌面提醒操作".to_string());
    }

    if !remove_reminder_card(&app, &card_id, Some(&task_id))? {
        return Ok(());
    }
    if action == "open" {
        app.emit_to(
            MAIN_LABEL,
            "dailyos://task-reminder-open",
            serde_json::json!({ "taskId": task_id }),
        )
        .map_err(|error| format!("无法发送提醒打开事件：{error}"))?;
        restore_main_window(&app);
    } else {
        app.emit_to(
            MAIN_LABEL,
            "dailyos://task-reminder-action",
            serde_json::json!({ "taskId": task_id, "action": action }),
        )
        .map_err(|error| format!("无法发送提醒操作事件：{error}"))?;
    }
    Ok(())
}

fn install_task_reminder_actions(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let actions = [true, false].into_iter().map(|is_zh| {
        ActionType::builder(desktop_text(is_zh, "task-reminder-zh", "task-reminder-en"))
            .actions(vec![
                Action::builder("complete", desktop_text(is_zh, "完成", "Complete")).build(),
                Action::builder("snooze", desktop_text(is_zh, "推迟 15 分钟", "Snooze for 15 minutes")).build(),
            ])
            .build()
    }).collect();
    app.notification().register_action_types(actions)?;
    let handle = app.clone();
    app.notification().on_action(move |event| {
        let action = event.action_id();
        if action == "tap" {
            restore_main_window(&handle);
            return;
        }
        if !matches!(action, "complete" | "snooze") {
            return;
        }
        if let Some(task_id) = event.notification().and_then(|note| note.extra().get("taskId")) {
            let _ = handle.emit_to(
                MAIN_LABEL,
                "dailyos://task-reminder-action",
                serde_json::json!({ "taskId": task_id, "action": action }),
            );
        }
    })
}

fn configured_update_endpoint() -> Result<Option<Url>, String> {
    let Ok(endpoint) = std::env::var("DAILYOS_UPDATER_ENDPOINT") else {
        return Ok(None);
    };
    let parsed = Url::parse(&endpoint).map_err(|error| error.to_string())?;
    if parsed.scheme() != "https" {
        return Err("更新服务必须使用 HTTPS".to_string());
    }
    Ok(Some(parsed))
}

fn normalize_release(mut release: serde_json::Value) -> Result<serde_json::Value, String> {
    let object = release
        .as_object_mut()
        .ok_or_else(|| "更新服务返回了无效的发布信息".to_string())?;
    if object.contains_key("platforms") {
        return Ok(release);
    }

    let version = object
        .remove("version")
        .or_else(|| object.remove("version_name"))
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or_else(|| "更新信息缺少版本号".to_string())?;
    let download_url = object
        .remove("url")
        .or_else(|| object.remove("download_url"))
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or_else(|| "更新信息缺少安装包地址".to_string())?;
    let signature = object
        .get("signature")
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "更新信息缺少安装包签名".to_string())?
        .to_owned();
    let notes = object
        .remove("notes")
        .or_else(|| object.remove("changelog"))
        .unwrap_or(serde_json::Value::Null);
    let pub_date = object
        .remove("pub_date")
        .or_else(|| object.remove("created_at"))
        .unwrap_or(serde_json::Value::Null);

    Url::parse(&download_url)
        .map_err(|error| error.to_string())?
        .scheme()
        .eq("https")
        .then_some(())
        .ok_or_else(|| "安装包地址必须使用 HTTPS".to_string())?;

    Ok(serde_json::json!({
        "version": version,
        "url": download_url,
        "signature": signature,
        "notes": notes,
        "pub_date": pub_date,
    }))
}

async fn fetch_update(app: &AppHandle) -> Result<Option<Update>, String> {
    let Some(endpoint) = configured_update_endpoint()? else { return Ok(None); };
    let response = reqwest::Client::new()
        .get(endpoint.clone())
        .send()
        .await
        .map_err(|error| format!("无法连接更新服务: {error}"))?;
    if response.status() == reqwest::StatusCode::NO_CONTENT
        || response.status() == reqwest::StatusCode::NOT_FOUND
    {
        return Ok(None);
    }
    let response = response
        .error_for_status()
        .map_err(|error| format!("更新服务请求失败: {error}"))?;
    let release = response
        .json::<serde_json::Value>()
        .await
        .map_err(|error| format!("无法读取更新信息: {error}"))?;
    let manifest = normalize_release(release)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| error.to_string())?
        .build()
        .map_err(|error| error.to_string())?;
    updater
        .restore_update(manifest)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn check_for_updates(app: AppHandle, silent: Option<bool>) -> Result<Option<String>, String> {
    let is_zh = desktop_is_zh(&app);
    let ok = desktop_text(is_zh, "确定", "OK").to_string();
    let Some(update) = fetch_update(&app).await? else {
        if silent.unwrap_or_default() {
            return Ok(None);
        }
        let _ = app
            .dialog()
            .message(desktop_text(is_zh, "DailyOS 已是最新版本。", "DailyOS is up to date."))
            .title(desktop_text(is_zh, "检查更新", "Check for Updates"))
            .buttons(MessageDialogButtons::OkCustom(ok))
            .blocking_show();
        return Ok(None);
    };

    let version = update.version.clone();
    let message = if is_zh {
        format!("发现 DailyOS {version}。现在下载并安装更新吗？")
    } else {
        format!("DailyOS {version} is available. Download and install it now?")
    };
    let should_install = app
        .dialog()
        .message(message)
        .title(desktop_text(is_zh, "DailyOS 更新", "DailyOS Update"))
        .buttons(MessageDialogButtons::OkCancelCustom(ok, desktop_text(is_zh, "取消", "Cancel").to_string()))
        .blocking_show();
    if !should_install {
        return Ok(Some(version));
    }

    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| format!("无法安装更新: {error}"))?;
    Ok(Some(version))
}

fn trusted_release_url(input: &str) -> Option<Url> {
    let url = Url::parse(input).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
        || input.chars().any(|character| character == '\\' || character.is_control() || character.is_whitespace())
    {
        return None;
    }

    let host = url.host_str()?.to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    if host == "github.com" && url.query().is_some() {
        return None;
    }
    if path.contains("%2f") || path.contains("%5c") {
        return None;
    }
    let trusted = match host.as_str() {
        "github.com" => path == "/jzhoucdt/dailyos/releases"
            || path.starts_with("/jzhoucdt/dailyos/releases/"),
        "objects.githubusercontent.com" | "release-assets.githubusercontent.com" => true,
        _ => false,
    };
    trusted.then_some(url)
}

#[tauri::command]
async fn open_trusted_release_url(url: String) -> Result<(), String> {
    let target = trusted_release_url(&url).ok_or_else(|| "Untrusted release URL".to_string())?;
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || open_release_in_browser(target))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("The desktop release opener is only available on Windows".to_string())
    }
}

#[cfg(windows)]
fn open_release_in_browser(target: Url) -> Result<(), String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let address: Vec<u16> = target.as_str().encode_utf16().chain([0]).collect();
    let result = unsafe {
        ShellExecuteW(null_mut(), windows_sys::w!("open"), address.as_ptr(), null(), null(), SW_SHOWNORMAL)
    } as isize;
    if result <= 32 {
        return Err(format!("Could not open the release in the system browser ({result})"));
    }
    Ok(())
}

fn restore_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_widget<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(WIDGET_LABEL) {
        let visible = window.is_visible().unwrap_or(false);
        if visible {
            let _ = window.hide();
        } else {
            let _ = window.show();
        }
    }
}

fn emit_sleep_toggle<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit_to(MAIN_LABEL, "dailyos://toggle-sleep", ());
}

fn quit<R: Runtime>(app: &AppHandle<R>) {
    app.exit(0);
}

fn desktop_tray_menu(app: &AppHandle, is_zh: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", desktop_text(is_zh, "打开 DailyOS", "Open DailyOS"), true, None::<&str>)?;
    let widget = MenuItem::with_id(app, "widget", desktop_text(is_zh, "显示或隐藏桌面小组件", "Show or Hide Desktop Widget"), true, None::<&str>)?;
    let sleep = MenuItem::with_id(app, "sleep", desktop_text(is_zh, "晚安 Sleep 模式", "Toggle Sleep Mode"), true, None::<&str>)?;
    let updates = MenuItem::with_id(app, "updates", desktop_text(is_zh, "检查更新", "Check for Updates"), true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", desktop_text(is_zh, "退出", "Quit"), true, None::<&str>)?;
    Menu::with_items(app, &[&open, &widget, &sleep, &updates, &exit])
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = desktop_tray_menu(app, desktop_is_zh(app))?;
    let icon_bytes = include_bytes!("../../public/icons/dailyos-192.png");
    let icon = tauri::image::Image::from_bytes(icon_bytes)?;
    TrayIconBuilder::with_id("dailyos-tray")
        .icon(icon)
        .tooltip("DailyOS")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => restore_main_window(app),
            "widget" => toggle_widget(app),
            "sleep" => emit_sleep_toggle(app),
            "updates" => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = check_for_updates(handle.clone(), None).await {
                        eprintln!("DailyOS update check failed: {error}");
                        let is_zh = desktop_is_zh(&handle);
                        let _ = handle
                            .dialog()
                            .message(desktop_text(is_zh, "无法检查更新，请稍后重试。", "Could not check for updates. Try again later."))
                            .title(desktop_text(is_zh, "检查更新失败", "Update Check Failed"))
                            .buttons(MessageDialogButtons::OkCustom(desktop_text(is_zh, "确定", "OK").to_string()))
                            .blocking_show();
                    }
                });
            }
            "exit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn apply_warm_titlebar<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
        };

        if let Ok(hwnd) = window.hwnd() {
            let warm_caption = 0x00F6_F6F2_u32;
            let dark_text = 0x0026_25_22_u32;
            let light_mode = 0_i32;
            unsafe {
                DwmSetWindowAttribute(
                    hwnd.0,
                    DWMWA_CAPTION_COLOR as u32,
                    (&warm_caption as *const u32).cast(),
                    std::mem::size_of_val(&warm_caption) as u32,
                );
                DwmSetWindowAttribute(
                    hwnd.0,
                    DWMWA_TEXT_COLOR as u32,
                    (&dark_text as *const u32).cast(),
                    std::mem::size_of_val(&dark_text) as u32,
                );
                DwmSetWindowAttribute(
                    hwnd.0,
                    DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                    (&light_mode as *const i32).cast(),
                    std::mem::size_of_val(&light_mode) as u32,
                );
            }
        }
    }
}

fn install_window_handlers<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        main.on_window_event({
            let main = main.clone();
            move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = main.hide();
                }
            }
        });
        apply_warm_titlebar(&main);
    }

    if let Some(widget) = app.get_webview_window(WIDGET_LABEL) {
        widget.on_window_event({
            let app = app.clone();
            let widget = widget.clone();
            move |event| {
                if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                    save_widget_geometry(&app, &widget);
                }
            }
        });
        restore_widget_state(app);
        let effects = tauri::window::EffectsBuilder::new()
            .effect(tauri::window::Effect::Acrylic)
            .color(Color(250, 249, 246, 224))
            .build();
        let _ = widget.set_effects(Some(effects));
    }
}

#[cfg(windows)]
struct StartupLock(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl StartupLock {
    fn acquire(identifier: &str) -> std::io::Result<Self> {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, WAIT_ABANDONED, WAIT_OBJECT_0},
            System::Threading::{CreateMutexW, WaitForSingleObject, INFINITE},
        };

        let name: Vec<u16> = format!("{identifier}-startup")
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        // The single-instance plugin creates its activation window after claiming its mutex.
        // Serialize startup until that window exists so a simultaneous launch cannot miss it.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        if matches!(
            unsafe { WaitForSingleObject(handle, INFINITE) },
            WAIT_OBJECT_0 | WAIT_ABANDONED
        ) {
            return Ok(Self(handle));
        }
        let error = std::io::Error::last_os_error();
        unsafe { CloseHandle(handle) };
        Err(error)
    }
}

#[cfg(windows)]
impl Drop for StartupLock {
    fn drop(&mut self) {
        use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::ReleaseMutex};

        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let startup_lock = StartupLock::acquire(&context.config().identifier)
        .expect("could not serialize DailyOS startup");

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        // Return from the synchronous Windows activation message before showing the window.
        let app = app.clone();
        tauri::async_runtime::spawn(async move { restore_main_window(&app) });
    }));

    let app = builder
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            toggle_desktop_widget,
            get_desktop_widget,
            notify_desktop_widget,
            get_launch_at_login,
            set_launch_at_login,
            set_widget_opacity,
            set_widget_pinned,
            get_widget_pinned,
            show_main_window,
            set_desktop_locale,
            show_native_notification,
            show_task_reminder,
            get_main_window_state,
            show_desktop_reminder_card,
            dismiss_desktop_reminder_card,
            get_reminder_card_geometry,
            set_reminder_window_height,
            list_desktop_reminder_cards,
            reminder_card_action,
            check_for_updates,
            open_trusted_release_url
        ])
        .setup(|app| {
            app.manage(Mutex::new(load_state(app.handle())));
            app.manage(Mutex::<ReminderStack>::default());
            app.manage(DesktopLocale(AtomicBool::new(false)));
            build_tray(app.handle())?;
            install_window_handlers(app.handle());
            install_task_reminder_actions(app.handle())?;
            Ok(())
        })
        .build(context)
        .expect("DailyOS desktop shell failed to start");
    #[cfg(windows)]
    drop(startup_lock);
    app.run(|_, _| {});
}

#[cfg(test)]
mod reminder_geometry_tests {
    use super::*;

    fn work_area(x: i32, y: i32, width: u32, height: u32) -> ReminderWorkArea {
        ReminderWorkArea {
            x,
            y,
            width,
            height,
            reserve_fallback_taskbar: false,
        }
    }

    #[test]
    fn height_follows_card_count_and_badge() {
        let h1 = reminder_window_height_css(1, false);
        let h2 = reminder_window_height_css(2, false);
        let h3 = reminder_window_height_css(3, false);
        let h3_badge = reminder_window_height_css(3, true);
        let expected = |cards: usize, badge: f64| {
            REMINDER_PADDING_Y * 2.0
                + cards as f64 * REMINDER_CARD_HEIGHT
                + (cards - 1) as f64 * REMINDER_CARD_GAP
                + badge
        };
        assert!((h1 - expected(1, 0.0)).abs() < 1e-9);
        assert!((h2 - expected(2, 0.0)).abs() < 1e-9);
        assert!((h3 - expected(3, 0.0)).abs() < 1e-9);
        assert!(
            (h3_badge - expected(3, REMINDER_BADGE_HEIGHT + REMINDER_CARD_GAP)).abs() < 1e-9
        );
        assert!(h2 > h1 && h3 > h2 && h3_badge > h3);
    }

    #[test]
    fn anchors_bottom_right_1080p_scale_1() {
        let work = work_area(0, 0, 1920, 1080);
        let h = reminder_window_height_css(1, false);
        let (pos, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, h);
        assert_eq!(size.width, REMINDER_CARD_WIDTH as u32);
        assert_eq!(size.height, h.round() as u32);
        assert_eq!(pos.x + size.width as i32, 1920 - 16);
        assert_eq!(pos.y + size.height as i32, 1080 - 16);
    }

    #[test]
    fn anchors_bottom_right_4k_scale_150() {
        let work = work_area(0, 0, 3840, 2160);
        let h = reminder_window_height_css(3, true);
        let (pos, size) = reminder_rect(&work, 1.5, REMINDER_CARD_WIDTH, h);
        assert_eq!(size.width, (REMINDER_CARD_WIDTH * 1.5).round() as u32);
        assert_eq!(size.height, (h * 1.5).round() as u32);
        let margin = (REMINDER_MARGIN * 1.5).round() as i32;
        assert_eq!(pos.x + size.width as i32, 3840 - margin);
        assert_eq!(pos.y + size.height as i32, 2160 - margin);
    }

    #[test]
    fn respects_taskbar_work_area() {
        // 1920x1080 monitor with a 48px taskbar: available height 1032.
        let work = work_area(0, 0, 1920, 1032);
        let h = reminder_window_height_css(2, false);
        let (pos, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, h);
        assert_eq!(pos.y + size.height as i32, 1032 - 16);
        assert_eq!(pos.x + size.width as i32, 1920 - 16);

        let fallback = ReminderWorkArea {
            reserve_fallback_taskbar: true,
            ..work_area(0, 0, 1920, 1080)
        };
        let scale = 1.5;
        let margin = (REMINDER_MARGIN * scale).round() as i32;
        let taskbar = (REMINDER_FALLBACK_TASKBAR * scale).round() as i32;
        let (pos, size) = reminder_rect(&fallback, scale, REMINDER_CARD_WIDTH, h);
        assert_eq!(pos.y + size.height as i32, 1080 - taskbar - margin);
        assert_eq!(pos.x + size.width as i32, 1920 - margin);
    }

    #[test]
    fn anchors_bottom_right_on_offset_secondary_monitor() {
        let work = work_area(2560, -525, 1440, 2560);
        let height = reminder_window_height_css(2, false);
        let (pos, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, height);
        assert_eq!(pos.x + size.width as i32, 2560 + 1440 - 16);
        assert_eq!(pos.y + size.height as i32, -525 + 2560 - 16);
        assert_eq!(size.width, REMINDER_CARD_WIDTH as u32);
        assert_eq!(size.height, height.round() as u32);
    }

    #[test]
    fn anchors_bottom_right_at_each_card_count() {
        let work = work_area(0, 0, 1920, 1080);
        for (count, visible, badge) in [(1, 1, false), (2, 2, false), (3, 3, false), (4, 3, true)] {
            let (pos, size) = reminder_rect(
                &work,
                1.0,
                REMINDER_CARD_WIDTH,
                reminder_expected_height_css(count),
            );
            assert_eq!(pos.x + size.width as i32, 1920 - 16);
            assert_eq!(pos.y + size.height as i32, 1080 - 16);
            assert_eq!(
                size.height,
                reminder_window_height_css(visible, badge).round() as u32,
            );
        }
    }

    #[test]
    fn anchors_two_cards_at_150_percent_scale() {
        let work = work_area(0, 0, 1920, 1080);
        let scale = 1.5;
        let height = reminder_window_height_css(2, false);
        let margin = (REMINDER_MARGIN * scale).round() as i32;
        let (pos, size) = reminder_rect(&work, scale, REMINDER_CARD_WIDTH, height);
        assert_eq!(size.width, (REMINDER_CARD_WIDTH * scale).round() as u32);
        assert_eq!(size.height, (height * scale).round() as u32);
        assert_eq!(pos.x + size.width as i32, 1920 - margin);
        assert_eq!(pos.y + size.height as i32, 1080 - margin);
    }

    #[test]
    fn expected_height_handles_empty_and_overflow_counts() {
        for (count, visible, badge) in [(0, 1, false), (1, 1, false), (3, 3, false), (5, 3, true)] {
            assert_eq!(
                reminder_expected_height_css(count),
                reminder_window_height_css(visible, badge),
            );
        }
        assert!(reminder_expected_height_css(5) > reminder_expected_height_css(3));
        assert!(reminder_expected_height_css(1) > 0.0);
    }

    #[test]
    fn measured_height_can_exceed_estimate_up_to_work_area() {
        let work = work_area(0, 0, 1920, 1032);
        for (height, expected) in [(170.0, 170), (675.0, 675), (9999.0, 1000)] {
            let (position, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, height);
            assert_eq!(size.height, expected);
            assert_eq!(position.y + size.height as i32, 1032 - 16);
        }
    }

    #[test]
    fn removing_cards_keeps_window_visible_until_the_last_card() {
        let card = |id: &str| ReminderCardPayload {
            id: id.into(),
            task_id: "same-task".into(),
            title: String::new(),
            body: String::new(),
            due_at: None,
            timing: None,
        };
        let mut cards = vec![card("first"), card("second"), card("third")];

        assert_eq!(take_reminder_card(&mut cards, "first", Some("other-task")), None);
        assert_eq!(take_reminder_card(&mut cards, "second", Some("same-task")), Some(false));
        assert_eq!(
            cards.iter().map(|card| card.id.as_str()).collect::<Vec<_>>(),
            ["first", "third"],
        );
        assert_eq!(take_reminder_card(&mut cards, "second", None), None);
        assert_eq!(take_reminder_card(&mut cards, "first", None), Some(false));
        assert_eq!(cards[0].id, "third");
        assert_eq!(take_reminder_card(&mut cards, "third", None), Some(true));
        assert!(cards.is_empty());
        assert_eq!(take_reminder_card(&mut cards, "third", None), None);
    }
}

#[cfg(test)]
mod release_url_tests {
    use super::trusted_release_url;

    #[test]
    fn accepts_public_dailyos_release_hosts() {
        for url in [
            "https://github.com/jzhoucdt/DailyOS/releases/latest",
            "https://github.com/jzhoucdt/DailyOS/releases/download/v1.0/DailyOS.msi",
            "https://objects.githubusercontent.com/releases/download/file?token=public",
            "https://release-assets.githubusercontent.com/releases/file?token=public",
        ] {
            assert!(trusted_release_url(url).is_some(), "{url}");
        }
    }

    #[test]
    fn rejects_untrusted_release_urls() {
        for url in [
            "https://github.com/other/DailyOS/releases",
            "https://github.com/jzhoucdt/other/releases",
            "https://github.com.untrusted.example/jzhoucdt/DailyOS/releases",
            "http://github.com/jzhoucdt/DailyOS/releases",
            "https://user@github.com/jzhoucdt/DailyOS/releases",
            "https://github.com:444/jzhoucdt/DailyOS/releases",
            "https://github.com/jzhoucdt/DailyOS/releases/../archive",
            "https://github.com/jzhoucdt/DailyOS/releases/tag%2fother",
            "https://untrusted.example/releases",
        ] {
            assert!(trusted_release_url(url).is_none(), "{url}");
        }
    }
}

#[cfg(test)]
mod csp_config_tests {
    use serde_json::Value;

    #[test]
    fn desktop_shell_uses_restricted_csp_without_global_tauri() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["app"]["withGlobalTauri"], false);
        let csp = config["app"]["security"]["csp"].as_str().unwrap();
        let script_src = csp.split(';').find(|part| part.trim().starts_with("script-src ")).unwrap();
        assert!(!script_src.contains("'unsafe-inline'"));
        assert!(script_src.contains("alicdn.com"));
        assert!(!csp.contains("https:;") && !csp.contains("http:;"));
    }
}
