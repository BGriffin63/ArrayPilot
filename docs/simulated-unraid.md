# Simulated Unraid Development Environment

## Purpose and safety boundary

`simulation/unraid-mock` is a dependency-free, in-memory HTTP service implementing the subset of the Unraid GraphQL API currently used by the BFF. It supports safe development of setup, inventory mapping, lifecycle actions, failure handling, and future runbooks without issuing commands to a production server.

The simulator:

- binds to `127.0.0.1` by default;
- requires the fake key `simulated-api-key`;
- keeps mutations only in memory and resets on restart;
- never scans the network or opens a connection to Unraid;
- refuses a non-loopback bind unless `UNRAID_SIM_ALLOW_REMOTE=true` is explicit;
- supports healthy, degraded, slow, and mutation-failure scenarios.

It is not a full Unraid emulator or a security boundary. Do not expose it to an untrusted network.

## Start the simulator

```powershell
npm run simulate:unraid
```

Defaults:

| Setting | Value |
| --- | --- |
| Base URL | `http://127.0.0.1:3443` |
| GraphQL URL | `http://127.0.0.1:3443/graphql` |
| API key | `simulated-api-key` |
| Scenario | `healthy` |

Start the existing application in two other terminals:

```powershell
npm run dev:backend
```

```powershell
npm run dev:frontend
```

Open `http://localhost:5173` and use the simulator base URL and fake key in setup. Leave self-signed trust off because the simulator uses loopback HTTP.

## Scenarios

```powershell
$env:UNRAID_SIM_SCENARIO = "degraded"
npm run simulate:unraid
```

| Scenario | Behavior |
| --- | --- |
| `healthy` | All supported reads and mutations succeed. |
| `degraded` | Docker and UPS queries return GraphQL errors; other resources remain available. |
| `slow` | Each GraphQL response is delayed by two seconds. |
| `mutation-failure` | Reads succeed and every mutation returns a GraphQL error. |

Use `UNRAID_SIM_DELAY_MS` for a custom delay and `UNRAID_SIM_PORT` or `UNRAID_SIM_API_KEY` for local conflicts. Supported operations follow `backend/src/services/unraidClient.ts`.

## Tests

```powershell
npm run test:simulator
```

Tests verify fake-key enforcement, the Docker query shape used by the BFF, and in-memory mutation state. End-to-end suites should start a fresh simulator per worker on an ephemeral port. Never point automated tests at a hostname or credential from a production environment, and never store real Unraid keys in CI secrets.

## Manual BFF connection check

With the development BFF and simulator running, use the non-persistent connection endpoint. Both the CSRF cookie and its matching header are required.

```powershell
$body = @{
  baseUrl = "http://127.0.0.1:3443"
  apiKey = "simulated-api-key"
  trustSelfSigned = $false
} | ConvertTo-Json

$null = Invoke-RestMethod -Uri "http://localhost:3001/api/auth/status" -SessionVariable simulatorSession
$csrf = $simulatorSession.Cookies.GetCookies([uri]"http://localhost:3001")["unpwa_csrf"].Value
Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:3001/api/servers/test" `
  -WebSession $simulatorSession `
  -Headers @{ "x-csrf-token" = $csrf } `
  -ContentType "application/json" `
  -Body $body
```

The expected result includes `ok: true`, no missing scopes, and `canWrite: true`.

## Extending the simulator

- Add only schema surface needed by an adapter contract test.
- Keep fixtures obviously synthetic and free of production identifiers.
- Prefer deterministic values where assertions depend on them.
- Model mutations in memory and assert postconditions through a later query.
- Add timeouts, partial data, disconnects, and schema incompatibility before equivalent production recovery logic.
- Keep loopback binding and fake-key validation enabled by default.
