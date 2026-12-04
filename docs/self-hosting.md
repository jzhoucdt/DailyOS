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

The HTTP port binds to `127.0.0.1` by default. To connect from another device, run either of these on the same host as Docker and enter the resulting HTTPS origin in **Server URL** on Windows or Android.

- **Tailscale Serve** runs inside your tailnet. Enable HTTPS for the tailnet and run `tailscale serve --bg http://127.0.0.1:8080`. Use the HTTPS URL printed by Tailscale. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
- **Cloudflare Tunnel** can expose DailyOS at your own hostname. Create a named tunnel and route the public hostname to `http://127.0.0.1:8080` through a `cloudflared` connector on the host. Keep DailyOS password authentication enabled and signup closed for a provisioned deployment. A cloud-hosted MCP client needs to reach OAuth discovery and MCP at this hostname. [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)

For your own HTTPS proxy, preserve the public `Host` and set `X-Forwarded-Proto: https`. Route requests to the `web` service so the UI, API, WebSocket, OAuth, and MCP share one origin. [MCP setup](mcp-setup.md)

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
