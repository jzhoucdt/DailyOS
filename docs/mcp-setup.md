# Connect a DailyOS MCP client

Use the **Streamable HTTP** transport at `https://dailyos.example.com/mcp/`, replacing the hostname with your DailyOS origin. A local client on the same host can use `http://127.0.0.1:8080/mcp/`. A cloud-hosted client needs to reach the HTTPS endpoint from its own network. [Self-hosting](self-hosting.md)

## OAuth 2.1 or personal access token

- **OAuth 2.1** uses discovery and authorization code with S256 PKCE. Add the server URL to your client, start its authorization flow, and sign in on the DailyOS page with your username or email and password. DailyOS MCP OAuth access uses both `read` and `write`.
- **Personal access token (PAT)** is available in DailyOS under **Settings → MCP access tokens** (MCP 访问令牌). Create a token with `read` for queries and add `write` for changes. Save it when displayed and have your client send `Authorization: Bearer <your-token>` on MCP requests. Revoke the token in DailyOS when you no longer need it.

The unauthenticated MCP endpoint returns `401`. To confirm that OAuth discovery is reachable, fetch `https://dailyos.example.com/.well-known/oauth-protected-resource` and check for `resource_name` equal to `DailyOS`.

## Client configuration

**Gemini CLI.** Register the HTTP server and authorize with `/mcp auth dailyos` inside Gemini CLI. For a PAT, configure `httpUrl` and `headers.Authorization` in the `mcpServers.dailyos` entry of your Gemini settings. [Gemini CLI MCP docs](https://geminicli.com/docs/tools/mcp-server/)

```sh
gemini mcp add --transport http dailyos https://dailyos.example.com/mcp/
```

**Claude Code.** Register the HTTP server and authenticate through `/mcp`. A PAT can be supplied with `--header "Authorization: Bearer $DAILYOS_MCP_TOKEN"` when adding the server. In Claude's connector UI, add a custom connector with the same HTTPS URL and follow its OAuth prompt. [Claude Code MCP docs](https://code.claude.com/docs/en/mcp)

```sh
claude mcp add --transport http dailyos https://dailyos.example.com/mcp/
```

**Antigravity.** Open the Agent panel's **MCP Servers** menu, select **Manage MCP Servers**, and open the raw config. Add `dailyos` under `mcpServers` with `serverUrl` set to the HTTPS endpoint. Follow the authorization prompt when offered or set `headers.Authorization` to the PAT Bearer header. [Antigravity MCP docs](https://antigravity.google/docs/mcp)

**Cursor.** Add this entry to `~/.cursor/mcp.json` or `.cursor/mcp.json` in the project and connect in **Settings → Tools & MCP**. For a PAT, add `headers.Authorization` to the `dailyos` entry and keep the credential in your local config or environment.

```json
{
  "mcpServers": {
    "dailyos": { "url": "https://dailyos.example.com/mcp/" }
  }
}
```

## The 42 DailyOS tools

By default, `/mcp/` exposes all 42 `daily_*` tools. To select modules, use `https://dailyos.example.com/mcp/?modules=tasks,calendar` or the equivalent `?toolsets=tasks,calendar`. This example includes task edits and schedule analysis. Add `views` for `daily_get_today` or `projects` for tags.

Use the same URL for discovery and calls. `tools/list` shows only tools in the selected modules, and `tools/call` rejects tools outside them. The filter does not grant permissions: a read-only token still cannot write.

Module names are case-insensitive. Repeated parameters and both aliases combine into one selection. Empty entries are ignored; an empty selection leaves all modules enabled. A list containing only unknown names matches no tools.

| Module | `read` | `write` |
| --- | --- | --- |
| `tasks` | `daily_list_tasks`, `daily_get_task`, `daily_list_comments` | `daily_create_task`, `daily_update_task`, `daily_batch_create_tasks`, `daily_batch_update_tasks`, `daily_complete_task`, `daily_abandon_task`, `daily_reopen_task`, `daily_delete_task`, `daily_create_subtask`, `daily_update_subtask`, `daily_delete_subtask`, `daily_toggle_subtask`, `daily_add_comment` |
| `calendar` | `daily_get_week_view`, `daily_analyze_schedule` | — |
| `focus` | `daily_get_focus_stats` | `daily_start_focus`, `daily_stop_focus`, `daily_log_focus`, `daily_delete_focus_session` |
| `habits` | `daily_list_habits`, `daily_get_habit_stats` | `daily_create_habit`, `daily_update_habit`, `daily_checkin_habit`, `daily_delete_habit`, `daily_delete_habit_checkin` |
| `projects` | `daily_list_projects`, `daily_list_tags` | `daily_create_project`, `daily_update_project`, `daily_delete_project`, `daily_upsert_tag`, `daily_delete_tag` |
| `views` | `daily_get_today`, `daily_get_overdue`, `daily_get_execution_summary`, `daily_get_view_preferences` | `daily_update_view_preferences` |

## Time zone and active hours

Read saved settings with `daily_get_view_preferences`. To change them, pass only the keys you want to update to `daily_update_view_preferences`. For example:

```json
{
  "preferences": {
    "timezone": "Europe/Paris",
    "active_hours_start": "09:00",
    "active_hours_end": "18:00"
  }
}
```

Use an IANA time zone and local 24-hour `HH:MM` times. The start must precede the end on the same day, even when you change only one boundary.

Date-based tools such as `daily_get_today` and `daily_get_focus_stats` use the saved time zone. `daily_analyze_schedule` also uses active hours to find free windows. Each explicit argument overrides its saved value for that call only. Unset values default to `Asia/Shanghai`, `08:00` and `22:00`, respectively.
