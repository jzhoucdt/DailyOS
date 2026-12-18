<p align='center'>
  <img src='docs/assets/hero-banner.png' alt='DailyOS' width='100%'>
</p>

<p align='center'>
  <b>An open-source, self-hosted alternative to TickTick &amp; Todoist — built AI-native with 42 MCP tools (Web / Windows / Android).</b>
</p>

<p align='center'>
  <a href='https://github.com/jzhoucdt/DailyOS'><img src='https://img.shields.io/github/stars/jzhoucdt/DailyOS?style=flat-square&logo=github' alt='GitHub stars'></a>
  <a href='./LICENSE'><img src='https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square' alt='License: AGPL-3.0'></a>
  <a href='#self-host-with-docker'><img src='https://img.shields.io/badge/self--hosted-100%25-5A4FD8?style=flat-square' alt='Self-hosted'></a>
  <a href='./docs/mcp-setup.md'><img src='https://img.shields.io/badge/MCP-42%20tools-5B86FF?style=flat-square' alt='MCP 42 tools'></a>
</p>

<p align='center'>
  <a href='https://dailyos-demo.pages.dev/'><strong>Live Demo</strong></a> · <a href='#self-host-with-docker'>Quick Start</a> · <a href='#ai-agents--mcp'>MCP Setup</a> · <a href='./README_CN.md'>中文文档</a>
</p>

## Why DailyOS?

We built DailyOS as an open-source, self-hosted alternative to TickTick and Todoist so your schedule and data stay yours for good. DailyOS works offline first and syncs changes in real time across Web, Windows, and Android when you're connected. From day one, we built DailyOS for AI agents, with 42 MCP tools that let them read your schedule, organize tasks, and time-block your day.

## AI Agents & MCP

Tell your agent "move Thursday's experiment to Saturday 8:30 and add a Thursday 9 pm review" and it calls `daily_list_tasks`, `daily_update_task` and `daily_create_task` for you.

Add this Streamable HTTP entry to Cursor's `mcp.json`. Replace the example origin with your DailyOS server and `YOUR_DAILYOS_PAT` with a personal access token from **Settings → MCP access tokens**. Grant `read` for queries and add `write` to let your agent make changes.

```json
{
  "mcpServers": {
    "dailyos": {
      "url": "https://dailyos.example.com/mcp/",
      "headers": { "Authorization": "Bearer YOUR_DAILYOS_PAT" }
    }
  }
}
```

In **Windsurf**, use the same entry in `mcp_config.json` with `serverUrl` in place of `url`. In **Claude Desktop**, add the HTTPS URL as a custom connector and sign in to DailyOS with OAuth.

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

Agents can edit habits with `daily_update_habit` and manage individual steps with `daily_create_subtask`, `daily_update_subtask`, and `daily_delete_subtask`. Save your time zone and active hours with `daily_update_view_preferences` so schedule analysis looks for free time within your day.

To limit which tools the client can discover and call, append `?modules=tasks,calendar` or `?toolsets=tasks,calendar` to the server URL. Include `views` for `daily_get_today`.

See the [full tool list and client setup](docs/mcp-setup.md) or the [AI agent deployment guide](docs/AI_AGENT_GUIDE.md).

## Screenshots

Images follow your GitHub light or dark theme.

<table>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/en/screenshot-calendar-week-dark.png'>
        <img src='docs/assets/en/screenshot-calendar-week-light.png' alt='DailyOS week calendar' width='100%'>
      </picture>
      <sub><b>Week calendar</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/en/screenshot-tasks-dark.png'>
        <img src='docs/assets/en/screenshot-tasks-light.png' alt='Tasks'>
      </picture>
      <sub><b>Tasks</b></sub>
    </td>
  </tr>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/en/screenshot-habits-dark.png'>
        <img src='docs/assets/en/screenshot-habits-light.png' alt='Habits'>
      </picture>
      <sub><b>Habits</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/en/screenshot-focus-dark.png'>
        <img src='docs/assets/en/screenshot-focus-light.png' alt='Focus'>
      </picture>
      <sub><b>Focus</b></sub>
    </td>
  </tr>
</table>

<details>
<summary>More screenshots...</summary>

- Filters ([light](docs/assets/en/screenshot-filters-light.png) · [dark](docs/assets/en/screenshot-filters-dark.png))
- Appearance and custom themes ([light](docs/assets/en/screenshot-settings-appearance-light.png) · [dark](docs/assets/en/screenshot-settings-appearance-dark.png))

</details>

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
| **MCP** | 42 `daily_*` tools with OAuth 2.1 or personal access tokens. |

## Three clients, one offline-first sync

Web, Windows (Tauri) and Android keep a local copy, work offline, and catch up as soon as they reconnect. Your data lives on your own devices and server.

## Custom themes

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

### Manual setup

Install Docker with Compose v2. After copying `.env.example`, set `POSTGRES_PASSWORD` and `JWT_SECRET` in `.env` to two separately generated random values before running the last command.

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS
cp .env.example .env  # Edit .env before starting Compose.
docker compose up -d --build --wait
```

Create the first account with `docker compose exec api python -m app.cli create-user --username admin --admin`. Set its password at the prompt, then open `http://localhost:8080` and sign in.

<details>
<summary>Generate values for .env</summary>

Run `openssl rand -hex 32` twice, once for each value. In Windows PowerShell, run the following command twice instead.

```powershell
& { $bytes = New-Object byte[] 32; $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($bytes); [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant() } finally { $rng.Dispose() } }
```

</details>

<details>
<summary>LAN access, HTTPS and advanced deployment</summary>

On a trusted LAN, set `DAILYOS_BIND` to the host's LAN IP in `.env`, rerun `docker compose up -d --wait` and enter `http://192.168.1.50:8080` (replace the IP) in a browser or the Android app. HTTP is unencrypted. Prefer HTTPS; the app supports self-signed certificates you have verified and installed on the device. If you override `CORS_ORIGINS`, keep `https://localhost` for the Android WebView.

For remote access, put the web service behind an HTTPS reverse proxy that preserves the public `Host` and sets `X-Forwarded-Proto: https`. Use that HTTPS origin as the server URL in the Windows or Android app. See the [self-hosting guide](docs/self-hosting.md) for tunnel options and managed PostgreSQL, and the [AI agent deployment guide](docs/AI_AGENT_GUIDE.md) for remote MCP routing.

</details>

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

[GNU AGPL-3.0](LICENSE) · [Third-Party Notices](THIRD_PARTY_NOTICES.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## Credits & Sponsors

Supported financially and technically by Zheyue (Nanjing) Technology Co., Ltd. (折跃（南京）科技有限公司) and Jieming (Hangzhou) Technology Co., Ltd. (杰鸣（杭州）科技有限公司).
