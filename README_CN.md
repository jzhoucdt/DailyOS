<p align='center'>
  <img src='docs/assets/hero-banner.png' alt='DailyOS · 日序' width='100%'>
</p>

<p align='center'>
  <b>开源自托管的全平台日程、待办、习惯与专注工作台 — 原生内置 42 个 MCP 工具（Web / Windows / Android）</b>
</p>

<p align='center'>
  <a href='https://github.com/jzhoucdt/DailyOS'><img src='https://img.shields.io/github/stars/jzhoucdt/DailyOS?style=flat-square&logo=github' alt='GitHub stars'></a>
  <a href='./LICENSE'><img src='https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square' alt='License: AGPL-3.0'></a>
  <a href='#docker-自托管部署'><img src='https://img.shields.io/badge/%E8%87%AA%E6%89%98%E7%AE%A1-100%25-5A4FD8?style=flat-square' alt='自托管'></a>
  <a href='./docs/mcp-setup.md'><img src='https://img.shields.io/badge/MCP-42%20tools-5B86FF?style=flat-square' alt='MCP 42 tools'></a>
</p>

<p align='center'>
  <a href='https://dailyos-demo.pages.dev/zh/'><strong>在线体验</strong></a> · <a href='#docker-自托管部署'>快速部署</a> · <a href='#ai-agent-与-mcp'>MCP 接入</a> · <a href='./README.md'>English</a>
</p>

## 为什么做 DailyOS？

我们把日序做成开源、可自托管的工具，让自己的日程和数据始终由自己掌控。Web、Windows 和 Android 都能离线使用，联网时实时同步。日序从第一天起就为 AI 智能体而设计，内置 42 个 MCP 工具，让它能读取日程、整理待办，并把任务排进日历的时间块。

## AI Agent 与 MCP

对 AI 说一句「把周四下午的实验挪到周六早 8:30，再加一个周四晚 9 点的复盘」，它会依次调用 `daily_list_tasks`、`daily_update_task` 和 `daily_create_task` 完成。

把下面的 Streamable HTTP 配置加入 Cursor 的 `mcp.json`。将示例域名换成你的 DailyOS 服务地址，再用「设置 → MCP 访问令牌」中生成的个人访问令牌替换 `YOUR_DAILYOS_PAT`。查询需要 `read` 权限，修改还需要 `write` 权限。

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

在 **Windsurf** 的 `mcp_config.json` 中使用相同配置，将 `url` 改为 `serverUrl`。在 **Claude Desktop** 中，将 HTTPS 地址添加为自定义连接器，再通过 OAuth 登录 DailyOS。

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

智能体可以用 `daily_update_habit` 修改习惯，用 `daily_create_subtask`、`daily_update_subtask` 和 `daily_delete_subtask` 管理子任务。通过 `daily_update_view_preferences` 保存时区和活跃时段后，日程分析会在该时段内查找空闲时间。

在服务地址后加上 `?modules=tasks,calendar` 或 `?toolsets=tasks,calendar`，即可限定客户端能发现和调用的工具。若要使用 `daily_get_today`，请在列表中加上 `views`。

参阅[完整工具列表与客户端配置](docs/mcp-setup.md)和 [AI 智能体部署指南（英文）](docs/AI_AGENT_GUIDE.md)。

## 截图

图片会跟随 GitHub 的亮色或暗色主题。

<table>
  <tr>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-calendar-week-dark.png'>
        <img src='docs/assets/screenshot-calendar-week-light.png' alt='日序周视图' width='100%'>
      </picture>
      <sub><b>日历周视图</b></sub>
    </td>
    <td width='50%'>
      <picture>
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-tasks-dark.png'>
        <img src='docs/assets/screenshot-tasks-light.png' alt='任务'>
      </picture>
      <sub><b>任务</b></sub>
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
        <source media='(prefers-color-scheme: dark)' srcset='docs/assets/screenshot-focus-dark.png'>
        <img src='docs/assets/screenshot-focus-light.png' alt='专注'>
      </picture>
      <sub><b>专注</b></sub>
    </td>
  </tr>
</table>

<details>
<summary>更多截图</summary>

**移动端**

<p align='center'>
  <img src='docs/assets/screenshot-mobile-tasks-light.png' alt='移动端任务' width='24%'>
  <img src='docs/assets/screenshot-mobile-calendar-light.png' alt='移动端日历' width='24%'>
  <img src='docs/assets/screenshot-mobile-focus-light.png' alt='移动端专注' width='24%'>
  <img src='docs/assets/screenshot-mobile-habits-light.png' alt='移动端习惯' width='24%'>
</p>

- 月历（[亮色](docs/assets/screenshot-calendar-month-light.png) · [暗色](docs/assets/screenshot-calendar-month-dark.png)）
- 筛选器（[亮色](docs/assets/screenshot-filters-light.png) · [暗色](docs/assets/screenshot-filters-dark.png)）
- 统计（[亮色](docs/assets/screenshot-stats-light.png) · [暗色](docs/assets/screenshot-stats-dark.png)）
- 外观设置（[亮色](docs/assets/screenshot-settings-appearance-light.png) · [暗色](docs/assets/screenshot-settings-appearance-dark.png)）
- 自定义配色（[亮色](docs/assets/screenshot-theme-sky-light.png) · [暗色](docs/assets/screenshot-theme-sky-dark.png)）
- [移动端一览](docs/assets/screenshot-mobile-light.png)
- [亮色与暗色对比](docs/assets/showcase-light-dark.png)

</details>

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
| **MCP · AI 生态** | 42 个 `daily_*` 工具，支持 OAuth 2.1 与个人访问令牌。 |

## 三端同步，离线优先

Web、Windows（Tauri）与 Android 都保留本地副本，离线可用，联网后立即追平。数据只存放在你自己的设备和服务器上。

## 自定义配色

选择主色预设，或分别调整亮色与暗色配色，并可用 JSON 导入导出。

## Docker 自托管部署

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

### 手动部署

安装 Docker 和 Compose v2。复制 `.env.example` 后，为 `POSTGRES_PASSWORD` 和 `JWT_SECRET` 各生成一个随机值并写入 `.env`，再运行最后一条命令。

```sh
git clone https://github.com/jzhoucdt/DailyOS.git
cd DailyOS
cp .env.example .env  # 先编辑 .env，再启动 Compose。
docker compose up -d --build --wait
```

运行 `docker compose exec api python -m app.cli create-user --username admin --admin` 创建第一个账号。按提示设置密码后，打开 `http://localhost:8080` 登录。

<details>
<summary>生成 .env 所需的随机值</summary>

运行两次 `openssl rand -hex 32`，两项各用一个值。使用 Windows PowerShell 时，改为运行两次以下命令。

```powershell
& { $bytes = New-Object byte[] 32; $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); try { $rng.GetBytes($bytes); [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant() } finally { $rng.Dispose() } }
```

</details>

<details>
<summary>局域网访问、HTTPS 与进阶部署</summary>

在可信局域网内，将 `.env` 中的 `DAILYOS_BIND` 设为主机的局域网 IP，重新运行 `docker compose up -d --wait`。Android 应用支持直连 `http://<局域网 IP>:<端口>`，例如 `http://192.168.1.50:8080`，也可简写为 `192.168.1.50:8080`。

HTTP 不加密，建议优先使用 HTTPS。局域网服务器启用 HTTPS 时，请明确填写 `https://`。Android 应用信任用户安装的证书；使用自签名证书时，请先在手机上验证并安装证书或其签发 CA。若在 `.env` 中自定义 `CORS_ORIGINS`，请保留 Android WebView 的来源 `https://localhost`。

远程访问时，在 Web 服务前配置 HTTPS 反向代理，保留公网 `Host` 并设置 `X-Forwarded-Proto: https`，再把 HTTPS 地址填入 Windows 或 Android 的服务器地址。隧道与托管 PostgreSQL 的配置见[自托管指南](docs/self-hosting.md)，远程 MCP 路由见 [AI 智能体部署指南（英文）](docs/AI_AGENT_GUIDE.md)。

</details>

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

[GNU AGPL-3.0](LICENSE) · [第三方开源声明](THIRD_PARTY_NOTICES.md) · [参与贡献](CONTRIBUTING.md) · [安全](SECURITY.md) · [更新日志](CHANGELOG.md)

## 赞助与致谢

本产品由折跃（南京）科技有限公司、杰鸣（杭州）科技有限公司提供技术与资金支持。
