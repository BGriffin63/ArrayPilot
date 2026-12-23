# Phase 1 Repository and Security Audit

## Scope and baseline

This assessment treats [Unraid-PWA](https://github.com/laurensguijt/Unraid-PWA) as the product foundation. It was prepared against upstream commit `282b85ca6a39af3538e8b326dbc65f1b844f928f` on `main`. The existing MIT license, 2026 Unraid PWA contributors copyright notice, attribution, application behavior, and visual system remain intact.

No production Unraid server was configured, discovered, or contacted. Runtime checks used the unconfigured application state, browser-intercepted fixtures already present upstream, and the loopback simulator in `simulation/unraid-mock`.

## Executive assessment

The project is a viable foundation, not a disposable prototype. Its strongest reusable decisions are the browser-facing backend-for-frontend (BFF), encrypted server credential store, Unraid GraphQL adapter and compatibility fallbacks, defensive response mappers, mobile-first React component set, polling/backoff behavior, multi-server registry, write confirmation UI, CSRF checks, write throttling, and action audit log.

The application is suitable for trusted-lab use after dependency and exposure review, but it is not ready to be an infrastructure control plane on an untrusted or broadly reachable network. The primary blocker is the absence of application authentication and authorization. CSRF and CORS are useful browser controls, but neither identifies a user nor prevents a network client from invoking the API. Other release blockers are server-side request forgery surfaces, possible API-key disclosure through a remote Docker icon URL, permissive self-signed TLS defaults, vulnerable locked dependencies, non-durable execution/audit primitives, and a failing end-to-end baseline test.

## Repository architecture

### Technology inventory

| Area | Current implementation | Notes |
| --- | --- | --- |
| Frontend | React 18, TypeScript, Vite 5, Lucide icons | Single-page PWA with local tab state; no URL router. |
| PWA | `vite-plugin-pwa` and Workbox | Auto-updating service worker; API GET responses cached for up to two minutes. |
| Backend | Express 4, TypeScript, Node HTTP/HTTPS clients | BFF serves `/api`, `/health`, and the production frontend bundle. |
| Unraid integration | GraphQL over HTTP(S), `x-api-key` | Handwritten queries/mutations with compatibility fallbacks and defensive mappers. |
| Persistence | AES-256-GCM encrypted JSON plus JSON-lines audit file | Files live in `backend/data` locally or `/app/data` in the container. |
| Packaging | Multi-stage Node 22 Alpine Dockerfile | One runtime container; frontend is copied into the backend public directory. |
| Deployment | Docker Compose and Unraid XML template | Published image uses mutable `latest`; default host port is 2442. |
| Testing | Node test runner, TypeScript checks, Playwright | Backend has 15 tests; one mocked browser smoke test exists and currently fails. |
| CI | GitHub Actions on Node 22 | Installs, type-checks, tests backend, and builds; no E2E, audit, image scan, or simulator test. |

The root package is an orchestrator rather than a workspace. Backend and frontend have separate manifests and lockfiles. This is simple and serviceable at the present size, though shared domain contracts will need a deliberate home as the API grows.

### Runtime data flow

1. The React PWA calls same-origin REST endpoints under `/api`.
2. The Express BFF validates request shapes and retrieves the active server record.
3. The BFF sends GraphQL queries or mutations to `<server-base-url>/graphql` with the stored `x-api-key`.
4. Compatibility mappers convert changing or partial Unraid responses into stable frontend response types.
5. The PWA polls status and resource endpoints, backing off after failure and reducing work when the tab is hidden.
6. Mutating operations pass through CSRF validation and an in-memory per-IP rate limiter, then append a minimal action result to `audit.log`.

### Frontend navigation and routes

There are no client-side URL routes. `App.tsx` selects one of five in-memory tabs:

| Tab | Existing capability |
| --- | --- |
| Overview | Server identity, CPU, memory, array summary, parity, UPS, access URLs, notifications. |
| Array | Array/pool/parity devices and start/stop actions. |
| Shares | Share allocation, capacity, cache, and disk placement. |
| Docker | Container inventory, details, web UI links, icons, start/stop/restart. |
| VMs | VM inventory, details, and state-sensitive lifecycle actions. |

Setup and settings are dialogs rather than routes. Server activation is global backend state, so all browser users of one deployment share the same active server.

### Backend HTTP API

| Method and path | Purpose | Current protection |
| --- | --- | --- |
| `GET /health` | Process liveness | None. |
| `POST /api/servers/test` | Test arbitrary Unraid URL/key | Validation only; no CSRF or rate limit. |
| `POST /api/servers` | Store and activate a server | CSRF, write rate limit. |
| `GET /api/servers` | List servers excluding keys | None. |
| `PUT /api/servers/:id` | Rename, recolor, change TLS trust or key | CSRF, write rate limit. |
| `POST /api/servers/:id/test-key` | Test replacement key | CSRF, write rate limit. |
| `POST /api/servers/:id/activate` | Change global active server | CSRF, write rate limit. |
| `DELETE /api/servers/:id` | Remove a server | CSRF, write rate limit. |
| `GET /api/servers/status` | Active server metadata and scopes | None. |
| `GET /api/settings/app` | Theme settings | None. |
| `PUT /api/settings/app` | Change theme settings | CSRF, write rate limit. |
| `GET /api/overview` | Aggregated monitoring view | None. |
| `GET /api/array` | Array inventory/status | None. |
| `GET /api/shares` | Share inventory | None. |
| `GET /api/docker` | Container inventory/status | None. |
| `GET /api/docker/:id/icon` | Proxy a container icon | None; upstream URL-derived. |
| `GET /api/vms` | VM inventory/status | None. |
| `POST /api/notifications/:id/archive` | Archive an Unraid notification | CSRF, rate limit, audit line. |
| `POST /api/docker/:id/:action` | Start, stop, or restart a container | CSRF, rate limit, audit line. |
| `POST /api/vms/:id/:action` | VM lifecycle action | CSRF, rate limit, audit line. |
| `POST /api/array/:action` | Start or stop the array | CSRF, rate limit, audit line. |

## Reuse recommendations

Retain and evolve these components:

- The React/Vite PWA and existing visual vocabulary: `FrostedCard`, pills, progress bars, dialogs, toasts, header, and floating tab bar.
- The BFF boundary. Unraid keys should remain server-side and never move into browser storage.
- `unraidClient.ts` as the first `InfrastructureProvider` adapter. Split it by resource area as it grows; do not replace its proven queries and fallbacks wholesale.
- Response mappers and their defensive defaults, which isolate the UI from GraphQL schema drift.
- Poll cancellation, visibility awareness, timeout handling, partial endpoint success, and exponential backoff.
- Multi-server credential records, server-specific accent color, connection testing, and active server switching.
- AES-GCM encryption format as a migration source. Replace file/key lifecycle without forcing users to re-enter credentials.
- Request validators, CSRF middleware, action confirmation UI, audit call sites, and scope-aware UI. These are layers to strengthen, not remove.
- Docker build, Compose packaging, Unraid template, CI checks, PWA manifest, and upstream design system.

## Limitations and security findings

### Critical and high priority

1. **No application authentication or authorization.** Any client that can reach the service can read infrastructure state, obtain server URLs, change the active server, and perform actions allowed by the stored Unraid key. Add authenticated sessions and deny-by-default role checks before broader deployment.
2. **Docker icon proxy can disclose the Unraid API key.** A container-controlled `net.unraid.docker.icon` label may be an absolute URL. `fetchDockerIcon` accepts that URL and `requestBinary` sends `x-api-key` to it. Restrict icon fetches to the configured Unraid origin, never forward credentials cross-origin, enforce an image byte limit, and preferably cache sanitized icons.
3. **Server connection testing is an unauthenticated SSRF primitive.** `/api/servers/test` accepts arbitrary HTTP(S) hosts and includes a caller-supplied key. Authentication, rate limiting, egress policy, DNS/IP classification, and an explicit private-network allowlist are required. Revalidate resolved addresses to address DNS rebinding.
4. **Locked dependencies contain known advisories.** On 2026-12-23, `npm audit` reported backend totals of 14 (4 moderate, 6 high, 4 critical) and frontend totals of 23 (1 low, 8 moderate, 12 high, 2 critical). Backend production-path advisories include Express transitive packages such as `proxy-addr`, `body-parser`, `path-to-regexp`, and `qs`; many other findings are build/test tooling. Upgrade through reviewed lockfile changes and regression tests, not `npm audit fix --force`.
5. **Self-signed TLS trust defaults to enabled.** Both global and per-server defaults permit certificate verification bypass. Make strict TLS the default; require a per-server, clearly visible exception with fingerprint capture or a custom CA bundle.
6. **The container runs as root by default.** Add an unprivileged runtime user, read-only root filesystem guidance, a writable data mount only, and dropped capabilities.

### Medium priority

- Encrypted credentials and the generated encryption key live in the same mounted directory. This protects against casual plaintext disclosure but not volume compromise. Use envelope encryption with an external master key option, explicit backup/restore, and key rotation.
- Store writes replace `servers.enc` directly with no lock or atomic rename. Concurrent requests can lose updates or leave a partial file. Migrate operational state to a transactional database.
- The active server is process-global persistent state, not user/session state. Concurrent operators can unexpectedly switch each other's context.
- `requestRaw` buffers entire upstream bodies and icon files without a response-size cap. A malicious or broken endpoint can exhaust memory.
- Upstream error strings are returned in API `detail` fields. Log full server-side context and return stable, sanitized public error codes.
- The audit log records timestamp, action, target, and result only. It has no actor, server, request ID, inputs digest, duration, error class, tamper evidence, rotation, or query API.
- The in-memory rate limiter resets at restart, is not shared across replicas, and depends on correct proxy trust.
- Security headers are absent: no Content Security Policy, frame restriction, HSTS policy, referrer policy, or permissions policy.
- API GET responses are cached by the service worker. This can leave sensitive and stale infrastructure data in Cache Storage. Cache only an explicit safe subset, tag freshness, and clear per-user caches on sign-out.
- CORS defaults to `*` when the environment value is absent. Use an explicit allowlist and fail closed in production. CORS is not access control.
- API write-scope detection defaults to writable when scopes are uncertain. Fail closed and prove the specific capability required by each mutation.
- No idempotency keys or durable operation state exist. A timeout during restart/array actions leaves the outcome ambiguous.

### Maintainability and operational gaps

- `api.ts`, `unraidClient.ts`, `mappers.ts`, the main app controller, and the global stylesheet are already large. Organize new work by domain module while moving existing code incrementally.
- Handwritten GraphQL fallbacks are pragmatic but not contract-tested against supported Unraid versions.
- Monitoring is current-state polling only; there is no historical store, retention policy, aggregation, or Zabbix connector.
- There is no scheduler, durable worker, retry policy, concurrency control, runbook state machine, or execution history.
- Scripts and privileged remote execution do not exist and must not be added as raw shell strings in HTTP handlers.
- A control plane installed on the managed Unraid host cannot verify that host's reboot while offline. Independent deployment must become the reference topology.
- Compose uses mutable `latest`, with no digest, database backup job, or migration job.
- CI omits E2E, dependency policy, secret scanning, SAST, container scanning, SBOM, and simulator contract tests.

## Verification results

| Check | Result |
| --- | --- |
| Clean upstream clone | Passed at commit `282b85c`; no initial local changes. |
| Dependency install | Passed from committed lockfiles. |
| Type checking | Passed for backend and frontend. |
| Backend tests | 15 of 15 passed. |
| Production build | Passed; PWA service worker generated. |
| Local backend health | Passed: `{"ok":true,"service":"unraid-pwa-bff"}`. |
| Local frontend | Passed: HTTP 200 from Vite. |
| Unconfigured safety state | Passed: proxied status returned `{"configured":false}`. |
| Simulator unit tests | 3 of 3 passed. |
| BFF to simulator connection | Passed; reported read/write scopes with no missing scopes. |
| Existing Playwright smoke test | Failed: dashboard heading was not found within five seconds. Preserved as a baseline defect. |
| Dependency audit | Failed policy gate due to 14 backend and 23 frontend advisories. |

The local host used Node 24.19.0, while the repository targets Node 22. Repeat the full gate under Node 22 in CI before release.

## Immediate decisions

1. Keep a modular TypeScript monolith for the next phases; add a separate worker process from the same codebase rather than microservices.
2. Make independent control-plane deployment the reference topology, while retaining all-in-one Unraid deployment for trusted small installations.
3. Gate new automation behind authentication, RBAC, durable job state, idempotency, and the high-priority network/credential fixes above.
4. Preserve current resource queries, mappers, and mobile components while introducing module boundaries around them.
5. Treat the simulator as the default development target and require explicit opt-in for real Unraid integration testing.
