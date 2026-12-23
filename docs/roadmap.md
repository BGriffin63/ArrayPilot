# ArrayPilot Development Roadmap

## Delivery principles

- Preserve working upstream behavior and visual identity behind characterization tests.
- Ship vertical, reversible increments; avoid a rewrite branch.
- Put authentication, durability, idempotency, and recovery ahead of expanding privileged actions.
- Use the simulator by default and require explicit approval for real-server integration tests.
- Treat mobile workflows, accessibility, backup/restore, and operational telemetry as acceptance criteria.

## Phase 0: Baseline and security gate

**Outcome:** a reproducible baseline suitable for continued development.

Deliverables:

- Pin Node 22 locally and in CI; run type check, unit, build, simulator, E2E, and container build on every change.
- Fix the Playwright smoke test; add setup, read-only, offline, and action-failure coverage.
- Upgrade vulnerable dependency chains; add an advisory policy with documented exceptions.
- Add application authentication, secure sessions, initial roles, and authorization middleware.
- Fix icon-origin credential disclosure and connection-test SSRF; add response size bounds and strict TLS defaults.
- Add security headers, production CORS/proxy validation, stable errors, and secret-redacted logs.
- Run the container as non-root and publish pinned tags plus SBOM/image scan results.
- Write decision records for identity, database/job engine, master-key source, and script transport.

Exit criteria:

- No unauthenticated infrastructure endpoint beyond liveness and intentional login/bootstrap.
- No unresolved critical/high production-path advisory without a signed risk exception.
- All baseline checks pass on Node 22 and supported mobile viewports.
- Threat model and restore procedure are reviewed.

## Phase 1: Durable platform core

**Outcome:** multi-user, multi-server state is durable and independent from managed servers.

Deliverables:

- PostgreSQL migrations for identity, servers, secrets, capabilities, jobs, audit, and outbox.
- One-time `servers.enc` import with backup and rollback instructions.
- Envelope encryption, rotation metadata, and external master-key configuration.
- Explicit server IDs in API paths; selection becomes a per-user preference.
- Versioned `/api/v1`, shared contracts, stable errors, and correlation IDs.
- Separate web/API and worker processes from the same codebase.
- Durable queue, leases, heartbeats, idempotency keys, per-server locks, and event timeline.
- Independent Compose deployment with database, health checks, backup, and migration runbook.

Exit criteria:

- Restarting either process does not lose or duplicate an accepted operation.
- Two users can operate different servers without changing each other's context.
- A restore recreates users, servers, secret envelopes, jobs, and audit events in a clean environment.

## Phase 2: Safe operations and execution history

**Outcome:** existing Docker, VM, notification, and array actions use durable operations.

Deliverables:

- Convert actions into job creation while retaining compatibility responses during migration.
- Capability-specific authorization and per-action reauthentication/approval policy.
- Postcondition checks, timeouts, classified retries, cancellation, and recovery guidance.
- Mobile running-job card, event timeline, retry/cancel controls, and searchable history.
- Structured audit events with actor, server, target, job, duration, result, and approval.
- Retention, export, and redaction policies.

Exit criteria:

- A lost HTTP connection or worker restart cannot make an action's outcome unknowable.
- Every write has an actor, server, job, postcondition, and terminal audit event.

## Phase 3: Script library

**Outcome:** operators can safely catalog, review, parameterize, and execute scripts.

Deliverables:

- Immutable versions, hashes, owners, tags, documentation, and typed parameters.
- Restricted runner transport with least-privilege identity and explicit argument/environment handling.
- Read-only vs mutating classification, review/approval, secret references, and runtime limits.
- Live bounded/redacted logs, artifacts, cancellation, and postcondition recording.
- Script library and run detail mobile views using existing visual patterns.

Exit criteria:

- No user parameter is interpolated into a shell command string.
- Runner compromise and credential scope are documented and constrained.
- Version and parameter digest make runs reproducible without exposing secrets.

## Phase 4: Runbooks and graceful reboot

**Outcome:** durable multi-step automation includes verified server reboot/recovery.

Deliverables:

- Versioned runbook model with sequential/parallel steps, conditions, retries, approvals, and compensation.
- Mobile-friendly builder plus a reviewable text/JSON representation.
- Preflight/postcondition library for array, Docker, VM, network, UPS, and Unraid health.
- Reboot template with drain, array stop, disconnect, recovery probes, identity validation, and workload resume.
- Maintenance locks and prevention of overlapping destructive runs.
- Failure injection tests covering disconnects at every reboot step.

Exit criteria:

- Reboot verification runs outside the managed server.
- A crash at any step resumes safely or pauses for operator decision without blind repetition.

## Phase 5: Scheduling, maintenance, and notifications

**Outcome:** automation runs predictably and communicates meaningful results.

Deliverables:

- Time-zone-aware schedules, maintenance windows, blackout dates, missed-run and overlap policy.
- Approval expiry, pause/resume, and calendar/list views.
- Transactional outbox and retrying notification deliveries.
- Email, webhook, and selected chat/push providers with secret isolation.
- Alert deduplication, grouping, acknowledgement, and escalation.

Exit criteria:

- DST, downtime catch-up, duplicate trigger, and provider outage tests pass.
- A job commit and its notification intent cannot diverge.

## Phase 6: Historical monitoring and Zabbix

**Outcome:** current operations are explained by useful history without rebuilding Zabbix.

Deliverables:

- Zabbix connection, host mapping, scoped token, webhook/event ingestion, and deep links.
- Health timeline combining jobs, Unraid events, and selected Zabbix triggers/metrics.
- Retention/downsampling and mobile sparklines with incident context.
- Alert-to-runbook suggestions requiring explicit approval by default.
- Reconciliation and gap detection after either system is offline.

Exit criteria:

- Historical views identify source, freshness, gaps, and retention.
- Integration failure cannot block core infrastructure operations.

## Phase 7: Production hardening and ecosystem

**Outcome:** supportable upgrades, larger fleets, and multiple deployment environments.

Deliverables:

- Load targets, fleet-scale polling controls, circuit breakers, and capacity guidance.
- HA web/worker support with shared rate limits and job coordination.
- Signed releases, provenance, SBOM, migration tests, rollback tooling, and support policy.
- Recovery drills, key-loss behavior, audit export, and security response process.
- Provider/runner extension contracts and Unraid/Zabbix compatibility matrix.

Exit criteria:

- Published SLOs, upgrade/rollback guarantees, recovery objectives, and support matrix pass release tests.

## Near-term backlog order

1. Repair E2E and add simulator-backed browser coverage.
2. Eliminate API-key forwarding to remote icon origins.
3. Authenticate every infrastructure API and enforce Viewer/Operator/Admin roles.
4. Close production dependency advisories and harden container/runtime headers.
5. Select the PostgreSQL job implementation and create schema/secret migration decisions.
6. Move one existing action end-to-end through a durable job as the reference slice.
7. Generalize that slice before building scripts or runbooks.
