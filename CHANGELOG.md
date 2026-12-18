# Changelog

## v0.2.8 (2026-12-18)

- Fixed TickTick CSV import compatibility and added a TickTick CSV import option in Settings.
- Standardized font sizes and alignment across all three rows in the task detail drawer.
- Fixed pen and stylus taps on calendar timeline tasks on Windows.

## v0.2.7 (2026-12-18)

- Aligned Date and Time in task details, showed same-day dates only once, and let users add a block from the Time row.
- Added unsynced-change warnings at sign-out and cleared local data when a session is revoked.
- Enforced single-use OAuth codes, validated avatar uploads, and added safeguards for sign-in and attachment sync.
- Added a TickTick CSV import API and restricted updates to trusted download links.
- Included database migrations `0010` and `0011` for self-hosted upgrades.

## v0.2.6 (2026-12-18)

- Fixed Windows pen interactions on the calendar timeline, including taps, drags, and pointer-leave cleanup.
- Prevented pass-through clicks from dismissing newly opened sheets and menus; added 17 unit tests.

## v0.2.5 (2026-12-18)

- Fixed mobile bottom-sheet ghost clicks and scroll/pull gesture conflicts, and removed the calendar timeline tap/hold dead zone.
- Clarified due dates versus scheduled time blocks in task details.
- Expanded the MCP server from 38 to 42 `daily_*` tools by adding habit updates and subtask creation, editing, and deletion.
- Added MCP module filtering, inlined batch task schemas, and unified time zone and active hours preferences.

## v0.2.4 (2026-12-14)

- Kept isolated calendar events full-width by calculating overlap lane caps per cluster.
- Fixed strict TypeScript narrowing in LAN host detection.

## v0.2.3 (2026-12-14)

- Enabled Android LAN HTTP and mixed-content connections while preserving the existing WebView scheme and local data.
- Defaulted addresses without a scheme to HTTP for private hosts and HTTPS for public domains.

## v0.2.2 (2026-12-09)

- Added iCalendar import, export, and read-only feed subscriptions, plus two-way CalDAV sync.
- Added OpenID Connect sign-in with PKCE and account linking.
- Fixed Windows reminder cards so each can be dismissed independently and the window hides after actions.

## v0.2.1 (2026-12-07)

- Added Pomodoro completion alerts and break presets. Stopwatch sessions now save without a break prompt.
- Showed completed sessions and live progress on the focus timeline without resetting the scroll position.
- Fixed lost focus notes and end times after sleep, tightened API validation, and added third-party license notices.

## v0.2.0 (2026-12-04)

- Added first-run web administrator setup, configurable registration and invite codes, and scheduled system announcements.
- Improved compatibility with Chrome 88 and Android 11 WebView.
- Documented three AI integrations: 38 `daily_*` MCP tools, the `dailyos` CLI, and the interactive REST API reference.

## v0.1.15 (2026-12-04)

- Fixed blank screens on Android 11 and older WebViews with Chrome 83 build targets and runtime polyfills.
- Added a bilingual WebView upgrade prompt when the app cannot start.

## v0.1.14 (2026-12-03)

- Fixed clicks on abandoned calendar blocks so they open task details without also opening the time-block creation dialog.
- Added regression tests for pointer and click interactions on abandoned blocks.

## v0.1.13 (2026-12-03)

- Kept abandoned tasks visible and clickable alongside overlapping active blocks in the calendar.
- Clarified how abandoning and deleting tasks affect history and statistics in the MCP, CLI, and agent skill documentation.
- Fixed Linux CI and Docker smoke builds, including the missing theme bootstrap file.

## v0.1.12 (2026-12-03)

- Added an interactive demo with separate English and Chinese entry points.
- Fixed mobile navigation and hid the desktop task details column when no task is selected.
- Changed the Android signing certificate. Sync or back up data before uninstalling v0.1.11 to install this APK.

## v0.1.11 (2026-12-03)

- Added bilingual English/Chinese UI across web, Windows, and Android, with server-synced language preferences.
- Improved device-session naming, deduplication, and revocation controls; refreshed English README screenshots.

## v0.1.10 (2026-12-02)

- Added the `dailyos` CLI, an agent skill, and an AI deployment guide.
- Added server-first update reminders and exposed the server version in the health and authentication APIs.
- Mirrored releases to Gitee and added Gitee fallback for app and CLI update checks.

## v0.1.9 (2026-12-02)

- Added four responsive layouts, smoother drawer transitions, and cloud theme sync.
- Anchored reminders to `start_at` and added profile sign-out and the `ALLOW_SIGNUP` registration toggle.
- Hardened Docker Compose deployment and added an AI Agent Guide for a workspace with 38 `daily_*` MCP tools.

## v0.1.8

Initial open-source release of DailyOS under GNU AGPL-3.0.

- Self-hosted tasks, calendar, projects, tags, habits, focus sessions, and saved filters.
- Web, Windows, and Android clients with a shared sync API.
- Docker Compose deployment with PostgreSQL and password login.
- 38 `daily_*` MCP tools with OAuth 2.1 and personal access token authentication.
