# ArrayPilot

Self-hosted, mobile-first Unraid management and automation platform in active development. ArrayPilot builds on [Unraid-PWA by laurensguijt and contributors](https://github.com/laurensguijt/Unraid-PWA), under its original MIT license.

**Development preview (0.2.0-alpha.1).** The dashboard, multi-server setup, array/share, Docker and VM views, supported lifecycle actions, administrator sign-in, and recent activity history are available. Durable runbooks, scheduled automation, multi-user roles, and reboot recovery are planned.

<p align="center">
  <img src="frontend/public/icon.svg" alt="Unraid PWA icon" width="128" />
</p>

## Screenshots

<p align="center">
  <img src="screenshots/dashboard-mobile.png" alt="Dashboard screenshot" width="220" />
  <img src="screenshots/storage-mobile.png" alt="Storage screenshot" width="220" />
</p>
<p align="center">
  <img src="screenshots/shares-mobile.png" alt="Shares screenshot" width="220" />
  <img src="screenshots/docker-mobile.png" alt="Docker screenshot" width="220" />
</p>
<p align="center">
  <img src="screenshots/vm-mobile.png" alt="VM screenshot" width="220" />
</p>

## Install the development preview

The planned Community Applications template is in `templates/arraypilot.xml`. Once the GitHub container image is publicly available, use that template or the Compose instructions below. The `edge` tag tracks successful builds of the main branch; it is a development channel.

ArrayPilot requires an administrator password of at least 16 characters. Choose a unique strong password before starting the container. Use a trusted network, preferably HTTPS through a reverse proxy.

### Using Pre-built Image (Recommended)

The release workflow publishes `ghcr.io/bgriffin63/arraypilot:edge` to GitHub Container Registry after validation succeeds.

Run these commands on your Unraid server terminal:

```bash
cd /mnt/user/appdata
git clone https://github.com/BGriffin63/ArrayPilot.git
cd ArrayPilot

# Set ARRAYPILOT_ADMIN_PASSWORD in .env
cp .env.example .env
nano .env

# Start using pre-built image
docker compose up -d

# Check status
docker compose ps
```

### Building From Source

If you prefer to build the image locally:

```bash
cd /mnt/user/appdata
git clone https://github.com/BGriffin63/ArrayPilot.git
cd ArrayPilot

# Set ARRAYPILOT_ADMIN_PASSWORD in .env
cp .env.example .env
nano .env

# Build and start
docker compose up -d --build

# Check status
docker compose ps
```

Open:

- `http://<UNRAID-IP>:2442`

First run in the UI:

1. Add your Unraid server URL (`https://<unraid-ip>:3443`)
2. Add your Unraid API key
3. Save setup

## Update On Unraid

```bash
cd /mnt/user/appdata/ArrayPilot
git pull
docker compose pull
docker compose up -d
```

## Stop / Start

```bash
cd /mnt/user/appdata/ArrayPilot
docker compose down
docker compose up -d
```

## Data Persistence

Persistent app data is stored in:

- `backend/data/servers.enc` (encrypted server credentials)
- `backend/data/encryption.key` (local encryption key)
- `backend/data/audit.log` (write action audit log)

Back up the `backend/data` folder.

## Configuration

For local development, `.env` is optional. Packaged deployments require `ARRAYPILOT_ADMIN_PASSWORD`.

Available variables (see `.env.example`):

- `UNRAID_BFF_PORT` (default `3001`, mapped to host port `2442` in `docker-compose.yml`)
- `UNRAID_BFF_ORIGIN` (CORS allowlist for cross-origin `/api` requests; same-origin usage on `http://<UNRAID-IP>:2442` does not need this)
- `UNRAID_BFF_ENCRYPTION_KEY` (optional override; if empty, app auto-generates and persists `backend/data/encryption.key`)
- `UNRAID_BFF_ALLOW_SELF_SIGNED` (`true`/`false`, default `false`)
- `UNRAID_BFF_TRUST_PROXY` (`false`, `true`, or proxy mode)
- `ARRAYPILOT_ADMIN_PASSWORD` (required for production, at least 16 characters; optional for loopback development)

## Local Development

```bash
npm --prefix backend install
npm --prefix frontend install
npm run dev:backend
npm run dev:frontend
```

On Windows PowerShell, use `npm.cmd` in place of `npm` if the execution policy blocks `npm.ps1`.

Frontend dev URL:

- `http://localhost:5173`

### Safe Unraid simulation

Run the loopback-only simulated Unraid GraphQL service without a real server:

```bash
npm run simulate:unraid
```

Use `http://127.0.0.1:3443` and the fake API key `simulated-api-key`. See [Simulated Unraid Development Environment](docs/simulated-unraid.md) for scenarios and safety controls.

## Project evolution documents

- [Phase 1 Repository and Security Audit](docs/phase-1-audit.md)
- [Target Architecture](docs/architecture.md)
- [Development Roadmap](docs/roadmap.md)
- [Existing Design System](docs/design-system.md)

## Quality Checks

```bash
npm run lint
npm run test
npm run test:simulator
npm run test:e2e
```

## License

MIT (`LICENSE`).
