# Third-Party Notices / 第三方开源声明

This document lists the open-source software used by DailyOS, the core open-source architecture behind it, and the attribution obligations that come with that distribution.

## Project License Notice / 项目许可证说明

DailyOS is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. The complete license text is available in [LICENSE](LICENSE). Because the project is AGPL-3.0, anyone who runs a modified version of DailyOS as a network-accessible service must offer the corresponding source code to its users, as required by AGPL-3.0 §13.

This file lists the core open-source architecture and the direct third-party open-source components used across all DailyOS clients and services — the backend service, the web frontend, the Windows desktop client, the Android mobile client, and the `dailyos-cli` command-line tool — together with their container base images and public font and icon assets.

Repository: [github.com/jzhoucdt/DailyOS](https://github.com/jzhoucdt/DailyOS)

Dependency names, version constraints, resolved versions, and licenses below describe direct dependencies and selected runtime packages installed through dependency extras. For the broader dependency trees, see the manifests and lockfiles referenced in the final section.

## Core Open-Source Architecture Overview / 核心开源架构概览

| Layer / 层级 | Core Open-Source Components / 核心开源组件 | Function / 功能 |
|---|---|---|
| Backend / 后端服务 | Python 3.12, FastAPI, SQLAlchemy (asyncio), Alembic, MCP Python SDK, PostgreSQL | HTTP API, persistence layer, schema migrations, MCP server endpoint |
| Web Frontend / Web 前端 | React 19, TypeScript, Vite, Tailwind CSS, Zustand, Dexie | User interface, client state management, local IndexedDB storage |
| Windows Desktop / Windows 桌面端 | Tauri 2, Rust | Native desktop shell hosting the web frontend, with OS integration plugins |
| Android Mobile / Android 移动端 | Capacitor 6, Kotlin, AndroidX, WorkManager, OkHttp | WebView shell, native background work scheduling, native HTTP stack |
| CLI / 命令行工具 | dailyos-cli, Python, HTTPX | Terminal client for the DailyOS API, packaged as `dailyos-cli` |
| Container & Runtime / 容器与运行时 | Docker, PostgreSQL 16, Python 3.12, Node.js 22, NGINX 1.28 | Service deployment, image builds, static asset serving and reverse proxy |

## Third-Party Open-Source Dependencies / 第三方开源依赖明细

### 1. Backend / 后端服务 (`backend/pyproject.toml`)

Python ≥ 3.12, managed with `pyproject.toml`. `Runtime` entries are required in production; `Dev (optional)` entries belong to the `dev` optional-dependency group and are not installed in release images.

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `fastapi` | Runtime — HTTP API / ASGI framework | `>=0.115,<1` (resolved 0.165.1) | MIT | [github.com/fastapi/fastapi](https://github.com/fastapi/fastapi) |
| `uvicorn[standard]` | Runtime — ASGI server | `>=0.34,<1` (resolved 0.55.0) | BSD-3-Clause | [github.com/Kludex/uvicorn](https://github.com/Kludex/uvicorn) |
| `sqlalchemy[asyncio]` | Runtime — ORM and async database toolkit | `>=2.0,<3` (resolved 2.1.9) | MIT | [github.com/sqlalchemy/sqlalchemy](https://github.com/sqlalchemy/sqlalchemy) |
| `asyncpg` | Runtime — async PostgreSQL driver | `>=0.29,<1` (resolved 0.32.0) | Apache-2.0 | [github.com/MagicStack/asyncpg](https://github.com/MagicStack/asyncpg) |
| `alembic` | Runtime — database schema migrations | `>=1.16,<2` (resolved 1.20.1) | MIT | [github.com/sqlalchemy/alembic](https://github.com/sqlalchemy/alembic/) |
| `pydantic` | Runtime — data validation and serialization models | `>=2.9,<3` (resolved 2.14.4) | MIT | [github.com/pydantic/pydantic](https://github.com/pydantic/pydantic) |
| `pydantic-settings` | Runtime — environment and config file loading | `>=2.7,<3` (resolved 2.16.4) | MIT | [github.com/pydantic/pydantic-settings](https://github.com/pydantic/pydantic-settings) |
| `pyjwt[crypto]` | Runtime — JWT encoding and decoding for authentication | `>=2.9,<3` (resolved 2.15.1) | MIT | [github.com/jpadilla/pyjwt](https://github.com/jpadilla/pyjwt) |
| `cryptography` | Runtime — cryptographic primitives for OIDC token verification | `>=3.4.0` via `pyjwt[crypto]` | Apache-2.0 OR BSD-3-Clause | [github.com/pyca/cryptography](https://github.com/pyca/cryptography) |
| `icalendar` | Runtime — iCalendar parsing and serialization | `>=6,<7` | BSD-2-Clause | [github.com/collective/icalendar](https://github.com/collective/icalendar) |
| `httpx` | Runtime — HTTP client for outbound requests | `>=0.27,<1` (resolved 0.29.0) | BSD-3-Clause | [github.com/encode/httpx](https://github.com/encode/httpx) |
| `mcp` | Runtime — Model Context Protocol server SDK | `>=1.15,<2` (resolved 1.30.0) | MIT | [github.com/modelcontextprotocol/python-sdk](https://github.com/modelcontextprotocol/python-sdk) |
| `python-multipart` | Runtime — `multipart/form-data` request parsing | `>=0.0.22,<1` (resolved 0.0.34) | Apache-2.0 | [github.com/Kludex/python-multipart](https://github.com/Kludex/python-multipart) |
| `lunar-python` | Runtime — Chinese lunar calendar conversion | `>=1.3,<2` (resolved 1.4.9) | MIT | [github.com/6tail/lunar-python](https://github.com/6tail/lunar-python) |
| `chinesecalendar` | Runtime — Chinese holiday and workday calendar data | `>=1.10,<2` (resolved 1.12.1) | MIT | [github.com/liriansu-opus/chinese-calendar](https://github.com/liriansu-opus/chinese-calendar) |
| `aiosqlite` | Runtime — async SQLite database driver | `>=0.20,<1` (resolved 0.22.1) | MIT | [github.com/omnilib/aiosqlite](https://github.com/omnilib/aiosqlite) |
| `tzdata` | Runtime — IANA time zone database (Windows only) | `>=2024.1; platform_system == "Windows"` (resolved 2026.6) | Apache-2.0 | [github.com/python/tzdata](https://github.com/python/tzdata) |
| `pytest` | Dev (optional) — test runner | `>=8,<10` (resolved 9.2.0) | MIT | [github.com/pytest-dev/pytest](https://github.com/pytest-dev/pytest) |
| `pytest-asyncio` | Dev (optional) — async test support | `>=0.24,<2` (resolved 1.5.0) | Apache-2.0 | [github.com/pytest-dev/pytest-asyncio](https://github.com/pytest-dev/pytest-asyncio) |
| `setuptools` | Build backend (PEP 517) | `>=69` | MIT | [github.com/pypa/setuptools](https://github.com/pypa/setuptools) |

*Note: `aiosqlite` declares its license through the `License :: OSI Approved :: MIT License` setuptools classifier; it is listed here as MIT.*

### 2. CLI / 命令行工具 (`cli/pyproject.toml`, package `dailyos-cli`)

Python ≥ 3.11. `dailyos-cli` is packaged under `cli/` and installed independently of the server.

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `httpx` | Runtime — HTTP client for the DailyOS API | `>=0.27` (resolved 0.29.0) | BSD-3-Clause | [github.com/encode/httpx](https://github.com/encode/httpx) |
| `pytest` | Dev (optional) — test runner | `>=8.0` (resolved 9.2.0) | MIT | [github.com/pytest-dev/pytest](https://github.com/pytest-dev/pytest) |
| `setuptools` | Build backend (PEP 517) | `>=77` | MIT | [github.com/pypa/setuptools](https://github.com/pypa/setuptools) |

### 3. Web Frontend / Web 前端 (`frontend/package.json`)

`dependencies` are bundled into the shipped web build and the Tauri/Capacitor shells. `devDependencies` are build- and test-time only and are not part of a distributed build output.

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `@capacitor/android` | Runtime — Android platform package for the Capacitor shell | `6.2.4` (locked 6.2.4) | MIT | [capacitorjs.com](https://capacitorjs.com) |
| `@capacitor/core` | Runtime — Capacitor runtime bridge | `6.2.4` (locked 6.2.4) | MIT | [capacitorjs.com](https://capacitorjs.com) |
| `dexie` | Runtime — IndexedDB wrapper for local storage | `^4.2.1` (locked 4.4.7) | Apache-2.0 | [dexie.org](https://dexie.org) |
| `lucide-react` | Runtime — icon set | `^0.546.0` (locked 0.546.0) | ISC | [lucide.dev](https://lucide.dev) |
| `motion` | Runtime — animation library | `^12.23.24` (locked 12.43.0) | MIT | [github.com/motiondivision/motion](https://github.com/motiondivision/motion) |
| `react` | Runtime — UI framework | `^19.2.0` (locked 19.3.1) | MIT | [react.dev](https://react.dev/) |
| `react-dom` | Runtime — DOM renderer for React | `^19.2.0` (locked 19.3.1) | MIT | [react.dev](https://react.dev/) |
| `zustand` | Runtime — client state management | `^5.0.8` (locked 5.1.0) | MIT | [github.com/pmndrs/zustand](https://github.com/pmndrs/zustand) |
| `@capacitor/cli` | Dev (build) — Capacitor command-line tooling | `6.2.4` (locked 6.2.4) | MIT | [capacitorjs.com](https://capacitorjs.com) |
| `@csstools/postcss-cascade-layers` | Dev (build) — PostCSS cascade-layer polyfill | `^6.0.2` (locked 6.0.2) | MIT-0 | [github.com/csstools/postcss-plugins](https://github.com/csstools/postcss-plugins/tree/main/plugins/postcss-cascade-layers#readme) |
| `@tailwindcss/vite` | Dev (build) — Tailwind CSS Vite integration | `^4.3.3` (locked 4.3.5) | MIT | [tailwindcss.com](https://tailwindcss.com) |
| `@testing-library/react` | Dev (test) — React component testing utilities | `^16.3.3` (locked 16.3.3) | MIT | [github.com/testing-library/react-testing-library](https://github.com/testing-library/react-testing-library#readme) |
| `@types/node` | Dev (build) — Node.js type definitions | `^22.14.0` (locked 22.20.7) | MIT | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) |
| `@types/react` | Dev (build) — React type definitions | `^19.2.0` (locked 19.3.3) | MIT | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react) |
| `@types/react-dom` | Dev (build) — React DOM type definitions | `^19.2.0` (locked 19.3.0) | MIT | [github.com/DefinitelyTyped/DefinitelyTyped](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/react-dom) |
| `@vitejs/plugin-react` | Dev (build) — React plugin for Vite | `^6.3.0` (locked 6.3.0) | MIT | [github.com/vitejs/vite-plugin-react](https://github.com/vitejs/vite-plugin-react/tree/main/packages/plugin-react#readme) |
| `fake-indexeddb` | Dev (test) — IndexedDB implementation for tests | `^6.2.4` (locked 6.2.8) | Apache-2.0 | [github.com/dumbmatter/fakeIndexedDB](https://github.com/dumbmatter/fakeIndexedDB) |
| `jsdom` | Dev (test) — DOM environment for tests | `^28.1.0` (locked 28.1.0) | MIT | [github.com/jsdom/jsdom](https://github.com/jsdom/jsdom) |
| `postcss` | Dev (build) — CSS transformation pipeline | `^8.5.34` (locked 8.5.34) | MIT | [postcss.org](https://postcss.org/) |
| `tailwindcss` | Dev (build) — utility-first CSS framework | `^4.3.3` (locked 4.3.5) | MIT | [tailwindcss.com](https://tailwindcss.com) |
| `typescript` | Dev (build) — TypeScript compiler | `~6.0.3` (locked 6.0.3) | Apache-2.0 | [typescriptlang.org](https://www.typescriptlang.org/) |
| `vite` | Dev (build) — build tool and dev server | `^8.4.0` (locked 8.4.0) | MIT | [vite.dev](https://vite.dev) |
| `vitest` | Dev (test) — unit test framework | `^4.1.0` (locked 4.1.12) | MIT | [vitest.dev](https://vitest.dev) |

### 4. Desktop Client — Tauri / Rust & JS / 桌面客户端

#### 4.1 Tauri JS / CLI layer (`frontend/src-tauri/package.json`)

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `@tauri-apps/plugin-http` | Runtime — JS bindings for the Tauri HTTP plugin | `2.9.0` (locked 2.9.0) | MIT OR Apache-2.0 | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `@tauri-apps/cli` | Dev (build) — Tauri build and packaging CLI | `2.13.0` (locked 2.13.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri#readme) |

#### 4.2 Rust crates (`frontend/src-tauri/Cargo.toml`, Edition 2021)

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `serde` | Runtime — serialization framework | `1` (locked 1.0.229) | MIT OR Apache-2.0 | [github.com/serde-rs/serde](https://github.com/serde-rs/serde) |
| `serde_json` | Runtime — JSON serialization | `1` (locked 1.0.154) | MIT OR Apache-2.0 | [github.com/serde-rs/json](https://github.com/serde-rs/json) |
| `tauri` | Runtime — desktop application framework and shell | `2` (locked 2.12.7) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `tauri-plugin-autostart` | Runtime — launch-at-login integration | `2` (locked 2.7.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-dialog` | Runtime — native file and message dialogs | `2` (locked 2.8.4) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-http` | Runtime — native HTTP client bridge | `2` (locked 2.9.0) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-notification` | Runtime — native desktop notifications | `2` (locked 2.8.1) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `tauri-plugin-updater` | Runtime — in-app update mechanism | `2.14` (locked 2.14.1) | Apache-2.0 OR MIT | [github.com/tauri-apps/plugins-workspace](https://github.com/tauri-apps/plugins-workspace) |
| `reqwest` | Runtime — HTTP client | `0.12` (locked 0.12.28, 0.13.5) | MIT OR Apache-2.0 | [github.com/seanmonstar/reqwest](https://github.com/seanmonstar/reqwest) |
| `url` | Runtime — URL parsing and manipulation | `2` (locked 2.5.9) | MIT OR Apache-2.0 | [github.com/servo/rust-url](https://github.com/servo/rust-url) |
| `tauri-build` | Build dependency — generates build-time context and resources | `2` (locked 2.7.6) | Apache-2.0 OR MIT | [github.com/tauri-apps/tauri](https://github.com/tauri-apps/tauri) |
| `windows-sys` | Runtime (target `cfg(windows)`) — Win32 API bindings | `0.59` (locked 0.45.0, 0.52.0, 0.59.0, 0.61.2) | MIT OR Apache-2.0 | [github.com/microsoft/windows-rs](https://github.com/microsoft/windows-rs) |

### 5. Mobile Client — Android / Gradle / 移动客户端 (`frontend/android/build.gradle`, `frontend/android/app/build.gradle`)

Kotlin / Gradle 8.9 / Capacitor 6. `implementation` dependencies are compiled and packaged into the release APK. `testImplementation` dependencies are used only by local unit tests and are neither linked nor packaged into any distributed artifact.

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `com.android.application` | Gradle Plugin — Android application build plugin | `8.7.3` | Apache-2.0 | [developer.android.com/build](https://developer.android.com/build) |
| `org.jetbrains.kotlin.android` | Gradle Plugin — Kotlin Android compiler plugin | `2.0.21` | Apache-2.0 | [github.com/JetBrains/kotlin](https://github.com/JetBrains/kotlin) |
| Gradle | Build Tool — build automation and dependency resolution | `8.9` | Apache-2.0 | [gradle.org](https://gradle.org) |
| `:capacitor-android` (`@capacitor/android`) | implementation — native Capacitor runtime for the WebView shell | `6.2.4` | MIT | [github.com/ionic-team/capacitor](https://github.com/ionic-team/capacitor) |
| `androidx.appcompat:appcompat` | implementation — backward-compatible Android UI components | `1.7.0` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/appcompat](https://developer.android.com/jetpack/androidx/releases/appcompat) |
| `androidx.activity:activity` | implementation — activity and result API support | `1.9.3` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/activity](https://developer.android.com/jetpack/androidx/releases/activity) |
| `androidx.core:core-ktx` | implementation — Kotlin extensions for Android core APIs | `1.15.0` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/core](https://developer.android.com/jetpack/androidx/releases/core) |
| `androidx.work:work-runtime-ktx` | implementation — WorkManager background task scheduling | `2.10.0` | Apache-2.0 | [developer.android.com/jetpack/androidx/releases/work](https://developer.android.com/jetpack/androidx/releases/work) |
| `com.squareup.okhttp3:okhttp` | implementation — HTTP client for native networking | `4.12.0` | Apache-2.0 | [github.com/square/okhttp](https://github.com/square/okhttp) |
| `junit:junit` | testImplementation (test-only, not distributed in APK) — unit test framework | `4.13.2` | EPL-1.0 | [github.com/junit-team/junit4](https://github.com/junit-team/junit4) |
| `org.json:json` | testImplementation (test-only, not distributed in APK) — JSON parsing in unit tests | `20240303` | Public Domain | [github.com/stleary/JSON-java](https://github.com/stleary/JSON-java) |

### 6. Container Base Images & Runtime Infrastructure / 容器基础镜像与运行时 (`docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`)

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| `postgres:16-alpine` | Database service — PostgreSQL 16 on Alpine Linux | `16-alpine` | PostgreSQL License (base image additionally under MIT and other OSS licenses) | [postgresql.org](https://www.postgresql.org/), [alpinelinux.org](https://alpinelinux.org/) |
| `python:3.12-slim` | Backend runtime image — Python 3.12 on Debian Slim | `3.12-slim` | PSF-2.0 (base image additionally under various OSI-approved licenses) | [python.org](https://www.python.org/), [debian.org](https://www.debian.org/) |
| `node:22-alpine` | Frontend build stage only — Node.js 22 on Alpine Linux | `22-alpine` | MIT (base image additionally under various OSS licenses) | [nodejs.org](https://nodejs.org/), [alpinelinux.org](https://alpinelinux.org/) |
| `nginx:1.28-alpine` | Static asset serving and reverse proxy — NGINX 1.28 on Alpine Linux | `1.28-alpine` | BSD-2-Clause (base image additionally under MIT and other OSS licenses) | [nginx.org](https://nginx.org/), [alpinelinux.org](https://alpinelinux.org/) |

### 7. Public Fonts & Icon Assets / 公开字体与图标资源 (`frontend/index.html`)

| Component | Scope / Purpose | Version | SPDX License | Homepage / Repository |
|---|---|---|---|---|
| Plus Jakarta Sans | Web font loaded via Google Fonts | Google Fonts hosted release | OFL-1.1 | [github.com/tokotype/PlusJakartaSans](https://github.com/tokotype/PlusJakartaSans) |
| Noto Sans SC | Web font loaded via Google Fonts — Simplified Chinese coverage | Google Fonts hosted release | OFL-1.1 | [github.com/notofonts/noto-cjk](https://github.com/notofonts/noto-cjk) |
| JetBrains Mono | Web font loaded via Google Fonts — monospaced text | Google Fonts hosted release | OFL-1.1 | [github.com/JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono) |
| `lucide-react` icons | Icon assets bundled with the web frontend | `^0.546.0` (locked 0.546.0) | ISC | [lucide.dev](https://lucide.dev) |

## License Compatibility & Attribution Notes / 许可证兼容性与致谢说明

**Copyright retained by upstream authors.** All third-party components listed above remain the property of their respective copyright holders and are governed solely by their own license terms. Nothing in the AGPL-3.0 license of DailyOS alters, supersedes, or relicenses those terms. Where a component ships its own NOTICE or attribution file inside its distribution, that file is preserved.

**License compatibility with AGPL-3.0.** Every runtime dependency distributed with DailyOS uses a permissive or AGPL-3.0-compatible license: MIT, MIT-0, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, PostgreSQL, PSF-2.0, OFL-1.1, and the dual-licensed `MIT OR Apache-2.0` / `Apache-2.0 OR MIT` combinations used by the Tauri and Rust crates. These are compatible with redistribution under AGPL-3.0. Where upstream requests attribution, it is provided through this file and through the upstream license texts shipped alongside each dependency.

**Android unit-test-only dependencies.** `junit:junit` (EPL-1.0) and `org.json:json` (Public Domain) are declared as `testImplementation` in the Android module. They are compiled only for local JVM unit tests on the build machine and are **not linked, merged, or packaged into any distributed release APK**. Because they never enter a distributed artifact, their licenses impose no obligation on DailyOS releases; they are documented here for transparency and for the benefit of anyone running the test suite.

**Transitive dependencies.** Direct dependencies are listed above; their transitive dependencies are pinned in the repository lockfiles:

- `frontend/package-lock.json` — full web frontend dependency tree
- `frontend/src-tauri/package-lock.json` — Tauri JS/CLI dependency tree
- `frontend/src-tauri/Cargo.lock` — full Rust crate dependency tree
- Gradle metadata in `frontend/android/` — resolved Android dependency graph

These lockfiles are the authoritative record of the exact versions that were built and shipped. Anyone auditing a release should treat the lockfile contents as the complete component inventory.

**Reporting compliance or attribution issues.** Corrections, missing attributions, or license-compliance questions are welcome via [GitHub Issues](https://github.com/jzhoucdt/DailyOS/issues) on the repository, or through the process described in [SECURITY.md](SECURITY.md) when the matter is sensitive. Please include the component name, the affected manifest or lockfile, and the license concern.

**Trademarks and third-party marks.** Product names, logos, and brand references remain the trademarks or registered trademarks of their respective owners and are used only to identify the components described here. No trademark license is granted by this document.
