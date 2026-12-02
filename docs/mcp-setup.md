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

## The 38 DailyOS tools

| Area | `read` | `write` |
| --- | --- | --- |
| Tasks and comments | `daily_list_tasks`, `daily_get_task`, `daily_list_comments` | `daily_create_task`, `daily_update_task`, `daily_batch_create_tasks`, `daily_batch_update_tasks`, `daily_complete_task`, `daily_abandon_task`, `daily_reopen_task`, `daily_delete_task`, `daily_toggle_subtask`, `daily_add_comment` |
| Calendar and summaries | `daily_get_today`, `daily_get_week_view`, `daily_get_overdue`, `daily_analyze_schedule`, `daily_get_execution_summary` | |
| Projects | `daily_list_projects` | `daily_create_project`, `daily_update_project`, `daily_delete_project` |
| Tags | `daily_list_tags` | `daily_upsert_tag`, `daily_delete_tag` |
| View preferences | `daily_get_view_preferences` | `daily_update_view_preferences` |
| Focus | `daily_get_focus_stats` | `daily_start_focus`, `daily_stop_focus`, `daily_log_focus`, `daily_delete_focus_session` |
| Habits | `daily_list_habits`, `daily_get_habit_stats` | `daily_create_habit`, `daily_checkin_habit`, `daily_delete_habit`, `daily_delete_habit_checkin` |
