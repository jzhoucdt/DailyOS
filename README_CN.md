<p align='center'><a href='README.md'>English</a> | <b>简体中文</b></p>

<p align='center'>
  <img src='docs/assets/hero-banner.png' alt='DailyOS · 日序' width='100%'>
</p>

<p align='center'>
  <b>规划一天，专注做事，让 AI 帮你管日程。</b><br>
  100% 开源 · 可自托管 · AI 原生 · Web / Windows / Android 离线优先同步。
</p>

<p align='center'>
  <a href='https://github.com/jzhoucdt/DailyOS'><img src='https://img.shields.io/github/stars/jzhoucdt/DailyOS?style=flat-square&logo=github' alt='GitHub stars'></a>
  <a href='https://github.com/jzhoucdt/DailyOS/blob/main/LICENSE'><img src='https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square' alt='License: AGPL-3.0'></a>
  <a href='https://github.com/jzhoucdt/DailyOS#docker-一键自托管'><img src='https://img.shields.io/badge/自托管-100%25-5A4FD8?style=flat-square' alt='自托管'></a>
  <a href='https://github.com/jzhoucdt/DailyOS/blob/main/docs/mcp-setup.md'><img src='https://img.shields.io/badge/MCP-38%20tools-5B86FF?style=flat-square' alt='MCP 38 tools'></a>
</p>

<p align='center'>
  <b>赞助与支持</b>：本项目由 <b>折跃（南京）科技有限公司</b> 赞助，提供资金与技术支持。<br>
  <a href='docs/AI_AGENT_GUIDE.md'>使用 AI 智能体部署并连接 DailyOS（英文）</a>
</p>

<p align='center'>
  <picture>
    <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-calendar-week-dark.png'>
    <img src='docs/assets/screenshot-calendar-week-light.png' alt='日序周视图' width='100%'>
  </picture>
</p>

日序（DailyOS）是一款可自托管的日程与任务管理工具，涵盖日历、任务、专注、习惯和自定义筛选器。网页、Windows 和 Android 客户端共用同一套同步 API，内置 MCP 端点提供 38 个 `daily_*` 工具，让 AI 智能体直接读取并管理你的日程。

## 亮点

| | |
| --- | --- |
| **日历** | 年 / 月 / 多周 / 周 / 日 / 日程 / 时间线视图，支持拖拽时间块。 |
| **任务** | 智能清单、清单、标签、优先级与子任务。 |
| **专注** | 番茄钟与正计时，与任务关联。 |
| **习惯** | 每日打卡、连续天数与月度统计。 |
| **筛选器** | 按日期、优先级、状态、清单和标签自由组合。 |
| **自定义配色** | 主色预设、亮暗独立配色、JSON 导入导出。 |
| **三端同步** | 离线优先，Web、Windows（Tauri）、Android 共用同步 API。 |
| **MCP · AI 生态** | 38 个 `daily_*` 工具，支持 OAuth 2.1 与个人访问令牌。 |

## 截图

图片会跟随 GitHub 的亮色或暗色主题。

<table>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-tasks-dark.png'>
        <img src='docs/assets/screenshot-tasks-light.png' alt='任务'>
      </picture>
      <sub><b>任务</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-focus-dark.png'>
        <img src='docs/assets/screenshot-focus-light.png' alt='专注'>
      </picture>
      <sub><b>专注</b></sub>
    </td>
  </tr>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-habits-dark.png'>
        <img src='docs/assets/screenshot-habits-light.png' alt='习惯'>
      </picture>
      <sub><b>习惯</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-filters-dark.png'>
        <img src='docs/assets/screenshot-filters-light.png' alt='筛选器'>
      </picture>
      <sub><b>筛选器</b></sub>
    </td>
  </tr>
</table>

### 移动端

<p align='center'>
  <img src='docs/assets/screenshot-mobile-tasks-light.png' alt='移动端任务' width='24%'>
  <img src='docs/assets/screenshot-mobile-calendar-light.png' alt='移动端日历' width='24%'>
  <img src='docs/assets/screenshot-mobile-focus-light.png' alt='移动端专注' width='24%'>
  <img src='docs/assets/screenshot-mobile-habits-light.png' alt='移动端习惯' width='24%'>
</p>

<details>
<summary>更多截图</summary>

- 月历（[亮色](docs/assets/screenshot-calendar-month-light.png) · [暗色](docs/assets/screenshot-calendar-month-dark.png)）
- 统计（[亮色](docs/assets/screenshot-stats-light.png) · [暗色](docs/assets/screenshot-stats-dark.png)）
- 外观设置（[亮色](docs/assets/screenshot-settings-appearance-light.png) · [暗色](docs/assets/screenshot-settings-appearance-dark.png)）
- [移动端一览](docs/assets/screenshot-mobile-light.png)
- [亮色与暗色对比](docs/assets/showcase-light-dark.png)

</details>

## AI 智能体与 MCP

对 AI 说一句「把周四下午的实验挪到周六早 8:30，再加一个周四晚 9 点的复盘」，它会依次调用 `daily_list_tasks`、`daily_update_task` 和 `daily_create_task` 完成。

```mermaid
flowchart LR
  A["AI 智能体 / MCP 客户端"] -->|"Streamable HTTP，OAuth 2.1 或 PAT"| B["DailyOS /mcp/"]
  B --> C[("同步 API + PostgreSQL")]
  C <--> D["Web"]
  C <--> E["Windows (Tauri)"]
  C <--> F["Android"]
```

| 分类 | 工具数 |
| --- | --- |
| 任务与评论 | 13 |
| 日历与汇总 | 5 |
| 清单、标签、视图偏好 | 9 |
| 专注 | 5 |
| 习惯 | 6 |

完整工具列表与客户端配置（Claude Code、Gemini CLI、Cursor、Antigravity）见 [docs/mcp-setup.md](docs/mcp-setup.md)。

## 三端同步，离线优先

Web、Windows（Tauri）与 Android 都保留本地副本，离线可用，联网后立即追平。数据只存放在你自己的设备和服务器上。

## 自定义配色

<p align='center'>
  <picture>
    <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-theme-sky-dark.png'>
    <img src='docs/assets/screenshot-theme-sky-light.png' alt='自定义配色' width='80%'>
  </picture>
</p>

选择主色预设，或分别调整亮色与暗色配色，并可用 JSON 导入导出。

## Docker 一键自托管

### 一键部署：直接把这段 Prompt 发给你的 AI（豆包 / WorkBuddy / Cursor / Claude Code / Codex / Trae）

```text
请帮我部署开源 AI 原生日程工作台 DailyOS（仓库：https://github.com/jzhoucdt/DailyOS ；如遇到 GitHub 网络不可达，请改拉国内镜像：https://gitee.com/jzhoucdt/DailyOS ）。
请先克隆仓库并阅读 `docs/AI_AGENT_GUIDE.md`，按指南先帮我自动探测本机 Docker 与网络环境、向我确认访问方式和是否开放多人注册（ALLOW_SIGNUP），再自动生成高强度随机密钥、完成部署并验收网页、MCP 与 CLI 可用！
```

### 一键配置 CLI 与 Agent Skill（发给本地终端 AI：Claude Code / Codex / 豆包 CLI / Cursor）

```text
请帮我安装并配置开源项目 DailyOS 的官方命令行工具 `dailyos` CLI 与 Agent Skill（仓库：https://github.com/jzhoucdt/DailyOS ；如 GitHub 不可达请用国内镜像 https://gitee.com/jzhoucdt/DailyOS ）。
请先阅读仓库里的 `skills/dailyos-cli/SKILL.md` 和 `cli/README.md`：
1. 在本机安装 `dailyos` CLI（`pip install ./cli` 或 `uv tool install ./cli`）；
2. 向我询问我的 DailyOS 服务器地址和在「设置 → MCP 访问令牌」里生成的 `dos_pat_...` 令牌，执行 `dailyos login` 完成配置并用 `dailyos status` 与 `dailyos tasks list --today --json` 验收连通；
3. 把 `skills/dailyos-cli/SKILL.md` 安装到你自己的技能/规则目录中，方便你以后随时直接用 `dailyos` CLI 帮我查日程、建任务、打卡和启动专注！
```

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS
cp .env.example .env
```

启动 Docker Compose 前，分别生成 `POSTGRES_PASSWORD` 和 `JWT_SECRET`，并将它们写入 `.env`。使用 OpenSSL 时分别运行 `openssl rand -hex 32`。在 Windows PowerShell 中，可分别运行以下命令：

```powershell
& { $bytes = New-Object byte[] 32; $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($bytes); [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant() } finally { $rng.Dispose() } }
```

```sh
docker compose up -d --build --wait
docker compose exec api python -m app.cli create-user --username admin --email admin@example.com --admin
```

打开 `http://localhost:8080` 登录。远程访问时，请在 Web 服务前放置 HTTPS 反向代理，保留主机名并设置 `X-Forwarded-Proto: https`，再把该地址填入 Windows 或 Android 登录页的服务器地址。托管 PostgreSQL、短信登录与人机验证等选项见 [自托管指南](docs/self-hosting.md)。

## 开发

需要 Python 3.12+ 与 Node 20.19+（或 22.12+）。

```sh
# backend/
python -m pip install -e '.[dev]'
python -m pytest

# frontend/
npm ci
npm run lint
npm test
```

[GNU AGPL-3.0](LICENSE) · [参与贡献](CONTRIBUTING.md) · [安全](SECURITY.md) · [更新日志](CHANGELOG.md)
