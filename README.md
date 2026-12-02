<p align='center'><b>English</b> | <a href='README_CN.md'>简体中文</a></p>

<p align='center'>
  <img src='docs/assets/hero-banner.png' alt='DailyOS' width='100%'>
</p>

<p align='center'>
  <b>Plan the day. Focus on the work. Let your AI agents help.</b><br>
  100% open source · self-hosted · AI-native · offline-first sync on Web, Windows and Android.
</p>

<p align='center'>
  <a href='https://github.com/jzhoucdt/DailyOS'><img src='https://img.shields.io/github/stars/jzhoucdt/DailyOS?style=flat-square&logo=github' alt='GitHub stars'></a>
  <a href='https://github.com/jzhoucdt/DailyOS/blob/main/LICENSE'><img src='https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square' alt='License: AGPL-3.0'></a>
  <a href='https://github.com/jzhoucdt/DailyOS#self-host-with-docker'><img src='https://img.shields.io/badge/self--hosted-100%25-5A4FD8?style=flat-square' alt='Self-hosted'></a>
  <a href='https://github.com/jzhoucdt/DailyOS/blob/main/docs/mcp-setup.md'><img src='https://img.shields.io/badge/MCP-38%20tools-5B86FF?style=flat-square' alt='MCP 38 tools'></a>
</p>

<p align='center'>
  <b>Sponsored by</b> <b>Zheyue (Nanjing) Technology Co., Ltd. (折跃（南京）科技有限公司)</b> &mdash; providing financial and technical support.<br>
  <a href='docs/AI_AGENT_GUIDE.md'>Deploy and connect DailyOS with an AI agent</a>
</p>

<p align='center'>
  <picture>
    <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-calendar-week-dark.png'>
    <img src='docs/assets/screenshot-calendar-week-light.png' alt='DailyOS week calendar' width='100%'>
  </picture>
</p>

DailyOS is a self-hosted planner for tasks, calendar, focus sessions, habits and saved filters. The web, Windows and Android clients share one sync API, and the built-in MCP endpoint exposes 38 `daily_*` tools so AI agents can read and manage your schedule directly.

## Highlights

| | |
| --- | --- |
| **Calendar** | Year, month, multi-week, week, day, agenda and timeline views with drag-and-drop time blocks. |
| **Tasks** | Smart lists, projects, tags, priorities and subtasks. |
| **Focus** | Pomodoro and stopwatch sessions linked to tasks. |
| **Habits** | Daily check-ins with streaks and monthly stats. |
| **Filters** | Combine date, priority, status, project and tag. |
| **Themes** | Accent presets, independent light and dark palettes, JSON import and export. |
| **Sync** | Offline-first, one sync API for Web, Windows (Tauri) and Android. |
| **MCP** | 38 `daily_*` tools with OAuth 2.1 or personal access tokens. |

## Screenshots

Images follow your GitHub light or dark theme.

<table>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-tasks-dark.png'>
        <img src='docs/assets/screenshot-tasks-light.png' alt='Tasks'>
      </picture>
      <sub><b>Tasks</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-focus-dark.png'>
        <img src='docs/assets/screenshot-focus-light.png' alt='Focus'>
      </picture>
      <sub><b>Focus</b></sub>
    </td>
  </tr>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-habits-dark.png'>
        <img src='docs/assets/screenshot-habits-light.png' alt='Habits'>
      </picture>
      <sub><b>Habits</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-filters-dark.png'>
        <img src='docs/assets/screenshot-filters-light.png' alt='Filters'>
      </picture>
      <sub><b>Filters</b></sub>
    </td>
  </tr>
</table>

### Mobile

<p align='center'>
  <img src='docs/assets/screenshot-mobile-tasks-light.png' alt='Mobile tasks' width='24%'>
  <img src='docs/assets/screenshot-mobile-calendar-light.png' alt='Mobile calendar' width='24%'>
  <img src='docs/assets/screenshot-mobile-focus-light.png' alt='Mobile focus' width='24%'>
  <img src='docs/assets/screenshot-mobile-habits-light.png' alt='Mobile habits' width='24%'>
</p>

<details>
<summary>More screenshots</summary>

- Month calendar ([light](docs/assets/screenshot-calendar-month-light.png) · [dark](docs/assets/screenshot-calendar-month-dark.png))
- Statistics ([light](docs/assets/screenshot-stats-light.png) · [dark](docs/assets/screenshot-stats-dark.png))
- Appearance settings ([light](docs/assets/screenshot-settings-appearance-light.png) · [dark](docs/assets/screenshot-settings-appearance-dark.png))
- [Mobile overview](docs/assets/screenshot-mobile-light.png)
- [Light and dark showcase](docs/assets/showcase-light-dark.png)

</details>

## AI agents and MCP

Tell your agent "move Thursday's experiment to Saturday 8:30 and add a Thursday 9 pm review" and it calls `daily_list_tasks`, `daily_update_task` and `daily_create_task` for you.

```mermaid
flowchart LR
  A["AI agent / MCP client"] -->|"Streamable HTTP, OAuth 2.1 or PAT"| B["DailyOS /mcp/"]
  B --> C[("Sync API + PostgreSQL")]
  C <--> D["Web"]
  C <--> E["Windows (Tauri)"]
  C <--> F["Android"]
```

| Area | Tools |
| --- | --- |
| Tasks and comments | 13 |
| Calendar and summaries | 5 |
| Projects, tags, view preferences | 9 |
| Focus | 5 |
| Habits | 6 |

Full list and client setup (Claude Code, Gemini CLI, Cursor, Antigravity): [docs/mcp-setup.md](docs/mcp-setup.md).

## Three clients, one offline-first sync

Web, Windows (Tauri) and Android keep a local copy, work offline, and catch up as soon as they reconnect. Your data lives on your own devices and server.

## Custom themes

<p align='center'>
  <picture>
    <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-theme-sky-dark.png'>
    <img src='docs/assets/screenshot-theme-sky-light.png' alt='Custom theme' width='80%'>
  </picture>
</p>

Pick an accent preset or tune the light and dark palettes separately, then import or export them as JSON.

## Self-host with Docker

### 🤖 1-Click AI Deployment: Paste this prompt to your AI coding agent (Claude Code / Codex / Cursor / WorkBuddy / Doubao / Trae)

```text
Please deploy DailyOS (https://github.com/jzhoucdt/DailyOS ; if GitHub is unreachable from your network, clone the China mirror at https://gitee.com/jzhoucdt/DailyOS instead) for me.
Clone the repo, read `docs/AI_AGENT_GUIDE.md` first, auto-detect my Docker & network environment, ask me about my preferred access mode and `ALLOW_SIGNUP` policy, generate strong random secrets, start the stack, and verify Web, MCP, and CLI access!
```

### ⚡ 1-Click CLI + Skill Setup (Paste to your local terminal AI: Claude Code / Codex / Cursor / Doubao CLI)

```text
Please install and configure the official `dailyos` CLI and Agent Skill from https://github.com/jzhoucdt/DailyOS (or China mirror https://gitee.com/jzhoucdt/DailyOS if GitHub is unreachable).
Read `skills/dailyos-cli/SKILL.md` and `cli/README.md` first:
1. Install the `dailyos` CLI locally (`pip install ./cli` or `uv tool install ./cli`);
2. Ask me for my DailyOS server URL and my `dos_pat_...` token (from Settings -> MCP Tokens), run `dailyos login`, and verify with `dailyos status` and `dailyos tasks list --today --json`;
3. Install `skills/dailyos-cli/SKILL.md` into your own skills/rules directory so you can manage my tasks, calendar, habits, and focus sessions directly via `dailyos` CLI!
```

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS
cp .env.example .env
```

Generate a separate value for each of `POSTGRES_PASSWORD` and `JWT_SECRET` and set them in `.env` before starting Docker Compose. With OpenSSL, run `openssl rand -hex 32` for each value. On Windows PowerShell, run this command for each value:

```powershell
& { $bytes = New-Object byte[] 32; $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($bytes); [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant() } finally { $rng.Dispose() } }
```

```sh
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --email admin@example.com --admin
```

Open `http://localhost:8080` and sign in. For remote access, put the web service behind an HTTPS reverse proxy that preserves the host and sets `X-Forwarded-Proto: https`, then enter that origin as the server URL in the Windows or Android app. See the [self-hosting guide](docs/self-hosting.md) for managed PostgreSQL, SMS login and captcha options.

## Development

Python 3.12+ and Node 20.19+ (or 22.12+).

```sh
# backend/
python -m pip install -e '.[dev]'
python -m pytest

# frontend/
npm ci
npm run lint
npm test
```

[GNU AGPL-3.0](LICENSE) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)
