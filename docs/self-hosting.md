# Self-host DailyOS

## Mode A (one PC or NAS)

Install Docker Engine or Docker Desktop with Compose v2. From the repository root, copy `.env.example` to `.env`. Generate two separate random values with `openssl rand -hex 32` and set `POSTGRES_PASSWORD` and `JWT_SECRET` in `.env`. Keep the `.env` file with your deployment secrets.

```sh
cp .env.example .env
# Edit .env before starting.
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8080/healthz
```

Compose runs database migrations before the API starts. The `postgres` volume stores the database and the `files` volume stores uploads. Back up PostgreSQL, the uploads, and your deployment secrets together. `docker compose down` stops the stack. Adding `-v` deletes the Compose data volumes.

### Create the first administrator

With password sign-in and a frontend release that includes the first-run wizard, open `http://127.0.0.1:8080` on the host. On a fresh database, the first visitor can create the administrator directly in the browser by entering a username and password. The wizard signs them in immediately. This works even with `SIGNUP_MODE=closed`. As soon as any user exists, including an account provisioned through the CLI, setup closes automatically. Complete setup before exposing a fresh deployment to other users.

You can also create the first administrator from the API container. The command prompts for the admin password.

```sh
docker compose exec api python -m app.cli create-user --username admin --admin
```

Set `SIGNUP_MODE` in `.env` to control self-registration.

- `closed` (default) accepts sign-ins for existing accounts. Provision new accounts with `create-user`.
- `invite` requires a valid invite code for password registration. An administrator can create codes through `POST /api/v1/admin/invites` and share them with intended recipients. SMS sign-in is available to existing accounts when configured.
- `open` permits self-registration without an invite code.

An explicit `SIGNUP_MODE` takes precedence over `ALLOW_SIGNUP`. With `SIGNUP_MODE` unset, legacy `ALLOW_SIGNUP=true` enables open registration. Apply changes to the deployment environment by recreating the API service.

### Connect from another device

**Trusted LAN only.** Compose binds to `127.0.0.1` by default. After creating the administrator, set `DAILYOS_BIND=192.168.1.50` in `.env` (use the Docker host's LAN IP), run `docker compose up -d --wait`, and restrict port `8080` to your LAN. HTTP sends credentials and data unencrypted; never expose this port to the internet.

The Android app supports direct connections to `http://<LAN-IP>:<PORT>`. Enter `http://192.168.1.50:8080` in **Server URL**, not `localhost`, which refers to the phone. For private IPv4 addresses and `.local` names, the app defaults to HTTP, so `192.168.1.50:8080` also works.

**Android CORS.** The WebView origin is `https://localhost`, even for an HTTP server. The API allows it by default. If you override `CORS_ORIGINS` in `.env`, keep it in the comma-separated list alongside other required origins, then run `docker compose up -d --wait` to apply the change. This origin is not the server URL.

**HTTPS (recommended).** Use HTTPS for remote access. For a LAN server using TLS, enter `https://` explicitly. The Android app trusts system and user-installed certificates. For self-signed HTTPS, verify and install the certificate or its issuing CA on each device first. The certificate must match the hostname or IP you enter.

For either tunnel below, keep the default loopback binding, run the connector on the Docker host and enter the resulting HTTPS origin in **Server URL** on Windows or Android.

- **Tailscale Serve** runs inside your tailnet. Enable HTTPS for the tailnet and run `tailscale serve --bg http://127.0.0.1:8080`. Use the HTTPS URL printed by Tailscale. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
- **Cloudflare Tunnel** can expose DailyOS at your own hostname. Create a named tunnel and route the public hostname to `http://127.0.0.1:8080` through a `cloudflared` connector on the host. Keep DailyOS password authentication enabled and signup closed for a provisioned deployment. A cloud-hosted MCP client needs to reach OAuth discovery and MCP at this hostname. [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)

For your own HTTPS proxy, preserve the public `Host` and set `X-Forwarded-Proto: https`. Route requests to the `web` service so the UI, API, WebSocket, OAuth, and MCP share one origin. [MCP setup](mcp-setup.md)

### OpenID Connect sign-in

Set `OIDC_ISSUER_URL` to the provider's HTTPS issuer URL and `OIDC_CLIENT_ID` to the registered client ID. Set `OIDC_CLIENT_SECRET` for a confidential client and store it in the deployment's `.env` file. `OIDC_DISPLAY_NAME` controls the sign-in button label and defaults to `SSO`. `OIDC_SCOPES` is space-separated and defaults to `openid email profile`.

Register the public DailyOS origin followed by `/api/v1/auth/oidc/callback` as the callback URL at the provider. Set `OIDC_REDIRECT_URI` to that full URL to override the origin inferred from the request. Recreate the API service after changing the environment.

### Calendar sync

In **Settings → Calendar Sync**, import an `.ics` file to add or update events and tasks, export an `.ics` snapshot, or create a read-only subscription feed. Anyone with the feed link can read the feed. Rotate or revoke the link from settings to disable an old URL.

For two-way sync, add a CalDAV account in your calendar client with the public HTTPS origin followed by `/caldav/`. Enter your DailyOS email or username and use a Personal Access Token created in settings as the password. DailyOS exposes separate event and task collections.

Forward `/.well-known/caldav` and `/caldav/` (including all subpaths) to the API. The bundled `web` service forwards these paths automatically. Preserve the original path, request body, and headers such as `Authorization`, `Depth`, `If-Match`, and `If-None-Match`. Allow `OPTIONS`, `PROPFIND`, `REPORT`, `GET`, `HEAD`, `PUT`, and `DELETE` through any outer HTTPS proxy. Discovery returns a `301` to `/caldav/`.

### Connecting AI Clients (3 Scenarios)

- **Local Coding Agents with Shell** (Claude Code, Codex, Cursor, OpenClaw): install the `dailyos` CLI + `skills/dailyos-cli/SKILL.md` — no public domain needed and zero resident MCP schema token overhead.
- **LAN Pure Chat / Desktop / Mobile MCP Clients** (Cherry Studio, Chatbox, Claude Desktop, mobile MCP apps): **no public domain or HTTPS required**. Point the client directly to `http://<LAN-IP>:<PORT>/mcp/` with `Authorization: Bearer <token>` using a PAT generated in **Settings → MCP access tokens**.
- **Cloud Web AI** (ChatGPT, Claude.ai, Gemini Web): requires a public HTTPS origin (custom domain, Cloudflare Tunnel, or Tailscale Funnel) + OAuth 2.1, because cloud servers cannot reach private LAN IPs.

## Mode B (managed PostgreSQL and API replicas)

1. Provision PostgreSQL and a database user that can apply the DailyOS migrations. Set `DATABASE_URL` in `.env` to the provider's connection URL. Use TLS and follow the provider's certificate instructions. Percent-encode special characters in the URL credentials. Keep `POSTGRES_PASSWORD` nonempty for Compose validation. The API connects to managed PostgreSQL using `DATABASE_URL`.
2. Set one strong `JWT_SECRET` across all API replicas. Mount the same persistent uploads filesystem at `/app/files` on every replica. On one Docker host the Compose `files` volume supplies this shared mount. On multiple hosts, provision shared storage writable by UID/GID `10001`.
3. Use the `migrate` service as a single job per deployment and wait for it to succeed before starting the API. On a single Docker host with managed PostgreSQL, Compose can do this with the command below.

   ```sh
   docker compose up -d --build --wait --scale db=0 --scale api=2
   docker compose ps
   ```

4. On a fresh database, create the first administrator from the web origin or with the CLI. [First-run setup](#create-the-first-administrator)

For a multi-host deployment, route the public web origin to your API replicas through a load balancer that supports WebSocket upgrades and forwards the public host and scheme. Keep the API and stateless MCP transport on each replica. WebSocket notifications are local to a replica. Clients connected elsewhere catch up through periodic sync pulls. Size the database connection budget for up to 30 connections per API replica, plus migration and operational connections.

## Demo workspace

Run the seed from the repository root against an isolated Compose deployment with password login. It creates a non-admin account with fictional tasks, projects, tags, habits, check-ins, and focus sessions. Dates are relative to the selected time zone. A second run leaves the existing account and its data alone.

```sh
docker compose cp scripts/seed_demo.py api:/tmp/seed_demo.py
docker compose exec -T api python /tmp/seed_demo.py --timezone Asia/Shanghai
```

Sign in with `demo@dailyos.local` and `DailyOSDemo123!`. Keep the demo stack local because the credentials are public.
