# ArrayPilot Target Architecture

## Architectural intent

ArrayPilot evolves Unraid-PWA into a reliable, self-hosted infrastructure control plane without discarding working code. The initial target is a modular monolith: one repository, one versioned API, one database, and two deployable processes (web/API and worker). This keeps operations understandable while providing the durability and isolation needed for automation.

The control plane should normally run independently from every server it manages. An all-in-one deployment on Unraid remains available for small trusted environments, but it cannot be the reference topology for reboot recovery verification.

## System context

```text
Mobile/Desktop PWA
        |
   HTTPS + session
        |
Reverse proxy / identity boundary
        |
ArrayPilot API -------------------- PostgreSQL
        |                               |
        | enqueue                       | jobs, history, inventory,
        v                               | audit, schedules, outbox
ArrayPilot Worker ----------------------+
   |        |          |
   |        |          +---- Notification providers
   |        +--------------- Zabbix API/webhooks
   +------------------------ Unraid GraphQL / restricted execution transport
```

The PWA never receives Unraid API keys, SSH credentials, notification secrets, or database credentials.

## Deployment units

### Web/API process

- Serves the existing compiled PWA and versioned REST API.
- Terminates authenticated sessions or validates identity asserted by a trusted proxy.
- Enforces RBAC and server/resource scope on every endpoint.
- Performs fast reads and validation but never executes long-running infrastructure work inline.
- Creates durable commands/jobs and returns an operation identifier.
- Streams or polls operation events for mobile progress views.

### Worker process

- Claims durable jobs with leases and heartbeats.
- Runs one idempotent step at a time with per-server concurrency controls.
- Calls Unraid, Zabbix, notification, and restricted script transports through adapters.
- Records step input digests, redacted output, timing, retries, and terminal status.
- Recovers abandoned jobs after crashes without blindly repeating unsafe steps.

### PostgreSQL

Use a transactional database for users/roles, servers, encrypted secret envelopes, inventory snapshots, automation definitions and versions, schedules, jobs, step attempts, audit events, notifications, and an outbox. A Postgres-backed job library can avoid introducing Redis initially. Raw high-cardinality metrics should remain in Zabbix or another time-series system; store only operational summaries and references needed by ArrayPilot.

### Identity boundary

Support local bootstrap administration with strong password hashing and an external OIDC provider behind one authorization model. Proxy-header identity must be disabled unless configured with trusted proxy addresses and validated headers.

## Backend module boundaries

Organize by business capability rather than technical layer and move existing code incrementally.

| Module | Responsibility | Foundation to reuse |
| --- | --- | --- |
| Identity | Login, sessions, MFA hooks, users, roles, API tokens | New; retain CSRF for cookie sessions. |
| Servers | Server registry, connectivity, capabilities, secret references | Existing secret store model and validators. |
| Inventory | Overview, array, shares, Docker, VMs, snapshots | Existing GraphQL queries, mappers, polling semantics. |
| Operations | Validation, idempotency, approvals, job creation | Existing action routes and confirmation intent. |
| Scripts | Versioned definitions, parameter schemas, restricted runners | New. |
| Runbooks | Versioned state machine, conditions, compensation | New. |
| Scheduling | Time zones, maintenance windows, overlap policy | New. |
| History | Runs, steps, logs, audit timeline, retention | Existing audit call sites become event producers. |
| Integrations | Zabbix, webhooks, email, push, chat providers | New. |
| Presentation | REST resources and event stream consumed by the PWA | Existing Express BFF and API wrapper. |

Define adapter interfaces such as `InfrastructureProvider`, `ScriptRunner`, `MonitoringProvider`, and `NotificationProvider`. The current Unraid client becomes the first `InfrastructureProvider`; compatibility fallbacks stay inside that adapter.

## Core data model

Suggested primary entities:

- `users`, `roles`, `role_bindings`, `sessions`, `api_tokens`
- `servers`, `server_capabilities`, `secret_envelopes`, `server_health`
- `inventory_snapshots`, with bounded retention
- `script_definitions`, `script_versions`, `parameter_schemas`
- `runbook_definitions`, `runbook_versions`, `runbook_steps`
- `schedules`, `maintenance_windows`
- `jobs`, `job_steps`, `step_attempts`, `job_events`, `log_chunks`
- `approvals`, `idempotency_keys`, `resource_locks`
- `audit_events`, `notification_rules`, `notification_deliveries`, `outbox_events`
- `integration_connections`, with secrets stored only through secret envelopes

Definitions and versions become immutable after use. Editing creates a new version, making historical runs reproducible.

## Durable operation model

Every mutation returns a job record, even when an action later completes in seconds.

```text
requested -> awaiting_approval -> queued -> running
                                      |         |
                                      |         +-> succeeded
                                      |         +-> failed
                                      |         +-> timed_out
                                      |         +-> cancelled
                                      +-> expired
```

Each step declares validated typed inputs, a redaction policy, required role/capability, maintenance policy, timeout, retry class, maximum attempts, idempotency strategy, postcondition, optional compensation, resource locks, and human-readable recovery guidance. Never infer that a timed-out write failed; query its postcondition before retrying.

## Graceful reboot runbook

Model reboot as a durable state machine rather than one request:

1. Acquire an exclusive server maintenance lock.
2. Verify connectivity, permissions, UPS state, array health, parity activity, and active jobs.
3. Optionally pause schedules and drain selected VMs/containers in dependency order.
4. Stop the array gracefully and verify the stopped state.
5. Submit the reboot command with an idempotency record.
6. Observe the expected disconnect within a bounded time.
7. Probe network, TLS, Unraid GraphQL, and server identity with exponential backoff.
8. Verify boot identity/time, array state, Docker/VM availability, storage health, and configured postconditions.
9. Resume schedules/workloads according to policy.
10. Release the lock and publish the audit/result event.

Because the control plane is external, it remains available throughout the server outage.

## Safe script execution

- Store scripts as immutable versions with hashes, owner, review state, and typed parameters.
- Prefer a constrained runner/agent or locked-down SSH identity over general root shell access.
- Never concatenate user input into shell text. Bind parameters through a runner protocol or strictly encoded arguments/environment.
- Separate read-only diagnostics from mutations and require stronger roles/approvals for the latter.
- Set working directory, environment allowlist, runtime identity, time/resource/output limits, and network policy.
- Stream bounded redacted output; retain encrypted full logs only where policy allows.
- Support dry-run only where the underlying operation genuinely guarantees it.
- Kill process groups on cancellation and still run postcondition/recovery checks.

## Security architecture

### Authorization

Begin with Viewer, Operator, Automation Author, Approver, and Administrator. Bind roles globally or to selected servers. Require explicit capabilities for array stop, reboot, forced VM stop, script execution, secret administration, and user administration. The API enforces authorization; hidden buttons are only a usability aid.

### Secrets

Use envelope encryption: a random data-encryption key per secret, authenticated encryption for the payload, and a master key supplied through a file, secret manager, or KMS. Store key version and support rotation. Never put secrets in job arguments, browser caches, URLs, event payloads, or audit text.

### Network controls

- Strict TLS by default, with custom CA support and explicit certificate fingerprint review for exceptions.
- Allowlisted destination schemes, ports, and resolved address ranges per connector.
- Recheck DNS at connection time and prevent redirects across policy boundaries.
- Never forward an Unraid key to an origin different from the configured server.
- Bound request/response size, time, redirects, and concurrency.
- Bind development services to loopback unless explicitly overridden.

### Web controls

Use secure HttpOnly SameSite session cookies, CSRF tokens for cookie-authenticated writes, a strict origin allowlist, CSP and frame restrictions, login/action rate limits, session revocation, reauthentication for dangerous operations, and secure cache clearing on logout. Do not cache authenticated API responses in the service worker by default.

### Audit

Audit actor, role, server, action, definition version, input digest, request/job/step IDs, result, duration, approval, source context, and error class. Use append-only events, restricted exports, retention policy, and optional external forwarding/tamper-evident chaining.

## Reliability and observability

- Separate liveness, readiness, and dependency health.
- Use structured logs with correlation IDs and secret redaction.
- Measure queue age, job duration/failure, adapter latency, retries, server reachability, schedule lag, notification delivery, and database health.
- Apply per-server circuit breakers and concurrency limits so one failing host cannot starve the fleet.
- Back up database and master key separately; automate restore drills.
- Use versioned forward migrations compatible with rolling web/worker upgrades where practical.
- Define retention and aggregation before collecting history.

## API evolution

Keep current endpoints working while introducing `/api/v1`. Add durable resources such as `/api/v1/jobs`, `/api/v1/runbooks`, and `/api/v1/servers/:id/operations`. Generate or validate shared contracts and publish stable error codes. Deprecate global active-server state by placing server IDs in API paths and keeping selection as a frontend preference.

## Interface evolution without visual drift

Preserve the dark gradient, translucent glass cards, orange primary accent, rounded geometry, compact typography, and floating bottom navigation. Extend the component library instead of introducing a second visual language.

Near term, keep the five resource tabs and add Automation/Activity through a More sheet. Once those areas mature and user testing supports it, converge on five mobile destinations:

1. Home: fleet health and the current overview experience.
2. Infrastructure: Array, Shares, Docker, and VMs in a segmented server detail view.
3. Automate: Scripts, runbooks, schedules, and maintenance windows.
4. Activity: Running jobs, history, approvals, alerts, and audit timeline.
5. More: Servers, integrations, users, security, appearance, and diagnostics.

Operational UI rules:

- Keep primary actions one-thumb reachable with touch targets at least 44 CSS pixels.
- Use bottom sheets for action configuration and full-screen mobile pages for multi-step editors.
- Show target server, impact, preconditions, approval need, and expected disruption before dangerous runs.
- Replace optimistic infrastructure-write toasts with a durable progress card linked to the job timeline.
- Reserve orange for brand/primary action; use consistent green/amber/red status semantics and never color alone.
- Maintain contrast over glass, keyboard/focus support, screen-reader labels, and reduced motion.
- Show freshness timestamps and conspicuous cached/stale/offline states.

## Compatibility strategy

- Add characterization and contract tests before moving an existing query, mapper, route, or component.
- Migrate one resource module at a time and retain old response shapes until the PWA consumer moves.
- Import the encrypted file store into the database once, retain a backup, and document rollback.
- Keep current Compose and Unraid template paths working during the deployment transition.
- Record decisions for authentication, database/job engine, execution transport, secret provider, and metric retention before implementation.
