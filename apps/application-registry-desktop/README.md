# Application registry desktop

Electron host for the shared registry management UI. The self-hosted web app
and this app use the same React source; desktop mode switches to hash routing and a
narrow preload bridge.

The main process owns two capabilities that are deliberately absent from the
web build:

- authenticated calls to the deployed canonical `/api/registry/*` routes;
- local, schema-constrained AI generation and document assistance through either
  **Codex** (`@openai/codex-sdk`) or **Antigravity** (`agy` CLI).

The registry bearer token crosses the narrow preload bridge only when entered,
is checked against the API's authenticated Registry health endpoint, and is
only then stored with Electron `safeStorage`. The API reads reviewed facts from
private MinIO; no object-store credential is shipped to either renderer.

## AI runtime configuration

Configure the local AI provider with environment variables (the dev `start`
target also loads defaults from the repository root `.env`, while explicit shell
variables always take precedence):

| Variable | Description |
| --- | --- |
| `CV_AI_PROVIDER` | Active AI provider: `codex` (default), `antigravity` (local `agy`), or `acprelay` (remote Antigravity via `acprelayd`). |
| `CV_AI_MODEL` | Optional model slug override (for Antigravity, see `agy models`). If omitted, uses the CLI default. |
| `CV_AI_EFFORT` | Optional reasoning effort (`minimal` \| `low` \| `medium` \| `high` \| `xhigh` for Codex; `low` \| `medium` \| `high` \| `xhigh` \| `max` for Antigravity). |
| `CV_AI_EXECUTABLE` | Optional absolute path to the active provider binary. |
| `CV_AGY_EXECUTABLE` | Optional path to `agy` when using `antigravity` (defaults to `PATH` and `~/.gemini/bin/agy`). |
| `CV_CODEX_EXECUTABLE` | Optional path to `codex` when using `codex`. |
| `CV_AI_TIMEOUT` | Optional turn timeout for `agy` / `acprelay` (for example `10m`, `300s`, `0s`). |
| `CV_ACPRELAY_URL` | Remote `acprelayd` URL (`https://...` or `wss://.../v1/tunnel`). Falls back to `ACPRELAY_URL` or `~/.paseo/plugin-settings/acprelay/acprelay.json`. |
| `CV_ACPRELAY_TOKEN` | Bearer token for `acprelayd`. Falls back to `ACPRELAY_TOKEN` or `acprelay.json`. |
| `CV_ACPRELAY_MODE` | Network mode: `tailscale` (default) or `direct` (TLS 1.3 + mTLS via `CV_ACPRELAY_TLS_CERT` / `CV_ACPRELAY_TLS_KEY`). |
| `CV_ACPRELAY_AGENT_PROFILE` | Remote agent profile on `acprelayd` (defaults to `antigravity`). |

## Build and run

From the repository root:

```sh
bunx nx run application-registry-desktop:build
bunx nx run application-registry-desktop:start
```

`REGISTRY_API_URL` and `REGISTRY_API_TOKEN` are used automatically when the app
inherits them (or loads them from the root `.env` during `start`). A packaged
app instead displays a first-run form and stores the values locally.

The Registry control at the top of the application sidebar shows the active
origin and opens the connection settings. Locally stored connections can change
their origin and optionally replace the encrypted token. The desktop main
process verifies proposed credentials against authenticated
`/api/registry/health` before saving them, then reloads the renderer so cached
data from different registries cannot be mixed. Environment-provided connections
are shown as read-only; update both variables and restart the app to change
them.

Create an unpacked Windows distribution with:

```sh
bunx nx run application-registry-desktop:package:windows
```

When developing from WSL, build that Win32 distribution and launch it as a
native Windows application with:

```sh
bunx nx run application-registry-desktop:start:windows:wsl
```

The launcher stages the unpacked application in
`%LOCALAPPDATA%\CV-Registry-Development` before starting it; Electron cannot be
run reliably from the `\\wsl.localhost` filesystem. `CV_AI_PROVIDER`,
`CV_AI_MODEL`, `CV_AI_EFFORT`, and `CV_AI_TIMEOUT` from `.env` or the shell are
forwarded to the Windows process. Provider sign-in state is owned by the native
CLI installation (`~/.codex` / `%USERPROFILE%\.codex` for Codex, or `agy`
authentication for Antigravity).

Each one-shot generation starts a fresh session without resuming prior context.
Document assistant turns persist and resume their own thread ID (`resumeThread`
for Codex, `--conversation` for Antigravity). The registry backend never
receives or stores AI conversations.

Signing and an installer are intentionally separate release concerns.
