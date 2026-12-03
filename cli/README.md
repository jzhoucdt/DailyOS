# DailyOS CLI

Use `dailyos` to manage a DailyOS v0.1.13 instance from Windows, macOS, or Linux. It connects to the instance's `/mcp/` endpoint and can call all 38 open-source DailyOS MCP tools.

## Install

From the repository root, use Python 3.11 or later and run either command.

```sh
python -m pip install ./cli
uv tool install ./cli
```

## Connect

Create a personal access token in DailyOS Settings under Security. Grant `read` for queries and add `write` for changes. The login command prompts for the token, verifies the connection, and saves the settings.

```sh
dailyos login --url https://dailyos.example.com
dailyos status --json
```

The CLI uses `--url` and `--token` first, then `DAILYOS_URL` and `DAILYOS_TOKEN`, then `~/.config/dailyos/config.json`. Set `DAILYOS_CONFIG` to use a different file. The saved token is protected by file mode `0600` on POSIX and by the local folder's permissions on Windows. For scripts, supply the token through the environment from your secret store. `login --no-verify` saves settings without connecting. `status` displays a masked token.

## Check for updates

Run `dailyos check-update` or `dailyos check-update --json` to check the latest release without a DailyOS login. The CLI tries GitHub first and falls back to Gitee if the GitHub check fails. In JSON, `source` is `github` or `gitee` after a successful check. Both `source` and `update_available` are `null` when the check is disabled or neither source returns a release version.

Successful commands check for updates using a 24-hour cache at `~/.config/dailyos/update_check.json`. Update hints go to stderr, so `--json` stdout stays machine-readable. Set `DAILYOS_NO_UPDATE_CHECK=1` to disable both checks.

## Use

```sh
dailyos tasks list --today --json
dailyos tasks add "Draft report" --due 2030-04-02T17:00:00-04:00 --priority 2
dailyos calendar --from 2030-04-01 --to 2030-04-07
dailyos projects list
dailyos tags list
dailyos habits list
dailyos focus start --duration 25
dailyos focus stop
dailyos tool --list --json
```

`--json` and `--timeout SECONDS` work before or after subcommands. Run `dailyos <command> --help` for supported arguments. Task shortcuts `--today` and `--week` use UTC due dates and default to open tasks. `--inbox` finds tasks without a project. Supply project and tag IDs or names, use comma-separated values for `--tags`, and repeat `--tag` to require several tags in a task search.

Calendar shows open due tasks and day metadata. It defaults to the current Monday–Sunday UTC week. Bounds are inclusive and accept UTC dates or ISO 8601 timestamps. A single bound gives a seven-day window. Habit commands default to the current UTC date. `focus list` shows completed sessions and `focus stats` also reports total elapsed seconds. Use `focus stop ID` for a session started elsewhere. With no ID, it uses the last session this CLI started with the same connection and configuration.

`dailyos tool --list --json` prints the live tool schemas. Pass a JSON object with `--args` or supply a UTF-8 JSON file to avoid shell quoting differences. [Agent Skill](../skills/dailyos-cli/SKILL.md)

```sh
dailyos tool daily_get_today --args-file today.json --json
```

The CLI is licensed under AGPL-3.0.
