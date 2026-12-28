# Orchestrator — Web Panel

Central server and web UI for the Orchestrator automation platform. Provides a visual flow editor, per-flow git versioning (branches, commits, clone/push), content-addressed artifact storage, execution history, scheduling, remote worker management with access policies, and an admin panel for users and secrets.

## Architecture

```
orchestrator-webpanel/
├── server/          # Express.js + TypeScript backend
│   └── src/                            # Layered MVC — deps flow http → domain → data (+ infra)
│       ├── server.ts                    # Composition root: wiring, routes, errorHandler, startup
│       ├── http/                        # Controller layer (transport only)
│       │   ├── routes/                  # REST endpoints: flows, executions, jobs, workers,
│       │   │                            #   schedules, triggers, secrets, users (thin)
│       │   ├── middleware/              # auth (JWT + API key), rbac, errorHandler
│       │   └── validators/              # zod schemas + validateBody middleware
│       ├── domain/                      # Business services (framework-free)
│       │   ├── execution/               # flowExecutor, nodeExecutor, artifactStore, executionLogs
│       │   ├── workers/workerService.ts # Access policy, liveness, node→worker dispatch
│       │   └── secrets/secretService.ts # ${{ secrets.X }} resolution
│       ├── data/                        # Data-access layer
│       │   ├── db/                      # ICollection abstraction (NeDB / MongoDB)
│       │   ├── models/                  # Typed entities
│       │   └── repositories/            # One typed repository per entity (flowRepository, …)
│       └── infra/                       # Adapters
│           ├── git/                     # Per-flow in-DB git repo (materialize, commit, store, smart-HTTP)
│           ├── scheduler/               # cronScheduler + eventBus
│           ├── crypto/aes.ts            # AES-256-GCM encrypt / decrypt
│           └── auth/tokens.ts           # API-key hashing + JWT sign/verify primitives
└── client/          # React + Vite frontend
    └── src/
        ├── App.tsx                      # Router, auth guard
        ├── api/                         # http.ts transport + per-domain clients (flowsApi, …)
        ├── components/
        │   ├── flows/                   # Flows list, execution list, flow detail
        │   ├── admin/                   # AdminLayout, UsersPanel, SecretsPanel, RawKeyModal, RoleBadge
        │   ├── schedule/                # SchedulePanel (cron / event / API trigger)
        │   ├── editor/                  # Full-screen flow editor layout
        │   └── node/                    # Custom React Flow node components
        ├── store/                       # Zustand stores + executors
        └── utils/                       # apiClient shim (→ api/), ANSI renderer, snippets, …
```

## Stack

| Layer | Technology |
|---|---|
| Backend runtime | Node.js ≥ 18, TypeScript (strict) |
| HTTP server | Express 4 |
| Database | NeDB (embedded, file-backed) **or** MongoDB — auto-selected by `MONGO_URI` |
| Auth | bcryptjs passwords · JWT session + refresh tokens · hashed API keys · optional proxy-auth: CAS/SSO ticket or GSSAPI (Kerberos httpd headers) |
| Versioning | In-DB git repo per flow (objects/refs in the database, smart-HTTP) |
| Encryption | AES-256-GCM (secrets at rest) |
| Scheduling | node-cron + custom event bus |
| Frontend | React 18, TypeScript, Vite |
| Styling | Tailwind CSS + custom `tc-*` design tokens |
| Editor | Monaco Editor (VS Code engine) |
| Flow graph | React Flow |
| State | Zustand |

## Quick Start

### Development

```bash
# Terminal 1 — backend (tsx)
npm run dev:server

# Terminal 2 — frontend (HMR via Vite)
npm run dev:client
```

Frontend dev server proxies `/api/*` to `http://localhost:3939`.

### Production

```bash
npm run build          # compiles server TS + bundles client
npm start              # serves everything on PORT (default 3939)
```

The server statically serves the built client and falls back to `index.html` for SPA routing.

## Environment Variables

Key variables (full reference with defaults: [`release/server.env.example`](../release/server.env.example)):

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3939` | HTTP port |
| `NODE_ENV` | `development` | `production` enforces the secrets guard + CORS allow-list |
| `MONGO_URI` | *(unset)* | Set → MongoDB; unset → embedded NeDB under `<WORK_DIR>/data` |
| `ADMIN_PASSWORD` | `admin` | Password for the auto-seeded admin account (first boot only) |
| `JWT_SECRET` | *(placeholder)* | Signs JWT session + refresh tokens (set a long random value in prod) |
| `ORCHESTRATOR_MASTER_KEY` | *(placeholder)* | AES key for secrets at rest — **never rotate after secrets exist** |
| `WORKER_REGISTRATION_SECRET` | *(placeholder)* | Shared secret workers must send on registration |
| `ORCHESTRATOR_WORK_DIR` | `process.cwd()` | Working directory for local node execution, inbox, NeDB `data/` |
| `NODE_EXECUTABLE_PATH` | *(auto)* | Node running the Backend JS nodes. Auto: the system Node, else the one embedded in the binary; `embedded` always picks the latter |
| `ORCHESTRATOR_BROWSER_PATH` | *(auto)* | Chromium-based browser used by Playwright bricks set to *Automatic* |
| `ORCHESTRATOR_MDM_TLS_VERIFY` | `false` | `true` verifies the certificates of subscribed MDM servers (model reads and the browser relay) |

> **Production guard:** with `NODE_ENV=production` the server refuses to start while `JWT_SECRET`, `ORCHESTRATOR_MASTER_KEY`, `WORKER_REGISTRATION_SECRET`, or `ADMIN_PASSWORD` are left at their placeholder/default values.

> **First-login note:** the `admin` user is created on first startup with the password from `ADMIN_PASSWORD`. Change it immediately.

## API Overview

All routes are prefixed `/api/v1`. Protected routes require either a JWT (`Authorization: Bearer <jwt>`) or an API key (`Authorization: ApiKey <key>`). Endpoints that can't set headers (SSE, downloads) also accept `?token=<jwt>`.

Full reference: [`documentation/API.md`](../documentation/API.md). A few entry points:

| Route | Auth | Description |
|---|---|---|
| `GET /ping` | public | Health check |
| `POST /auth/login` | public | Obtain `{ accessToken, refreshToken, user }` |
| `GET /flows` | required | List flows |
| `POST /flows/:id/execute` | admin/operator | Run a flow (optional `{ workerId, branch }` variant overrides) |
| `GET /flows/:id/branches` | required | List git branches |
| `POST /flows/:id/artifacts` | edit | Upload a raw-binary artifact (content-addressed) |
| `GET /flows/:id/outputs/browse?path=` | edit | List the execution folder, to choose the output files to keep |
| `GET /executions/:id/stream` | required | SSE stream of live / historical logs |
| `GET /workers` | required | List registered workers |
| `PATCH /workers/groups/:group/access` | admin | Set a worker group's access policy |
| `POST /secrets` | admin/operator | Create encrypted secret |
| `POST /users/:id/apikeys` | admin | Issue an API key |
| `GET /mdm/connections` | required | Subscribed MDM instances (CRUD: admin/operator, delete: admin) |
| `GET /mdm/connections/:id/model` | required | The MDM model (entities, systems, lifecycles, contracts) and the organisations, spaces and roles — also the connection test |
| `ALL /mdm/connections/:id/proxy/…` | admin/operator | Relay to the MDM API (all but signing in), for MDM bricks run in the browser |
| `POST /mdm/brick` | admin/operator | The `data` of an MDM brick node (settings and generated code), for scripts that create flows |

Git smart-HTTP lives outside `/api/v1`, under `/git/:flowId` (HTTP Basic: login + API key) — `git clone`/`pull`/`push` a flow.

## Features

**Flow Editor** — drag-and-drop node graph with Monaco-powered code editor. Supports JavaScript (inline), JS Backend, Python, Groovy, PowerShell, Batch, Shell, and sub-flow nodes (the Playwright and MDM bricks are guided JS nodes). Goto/condition nodes enable branching.

**Git versioning** — every flow is an in-DB git repo. Editor saves become commits (amend-or-new-commit heuristic), you work on **branches**, and you can `git clone`/`pull`/`push` a flow over smart-HTTP. Flow versions (snapshots) coexist with the git history.

**Variants** — run/schedule the same flow as independent "subrows", each with a different worker and/or branch override.

**Execution Engine** — DAG-based flow runner with per-node retry, timeout, and stop-on-error. JavaScript nodes run inline; all other types spawn isolated child processes. Remote execution is delegated to an assigned worker agent.

**Artifacts** — files attached to a flow, stored once by `sha256` (content-addressed), chunked above 8 MB, dropped to disk before a run, auto-unpacked if an archive. Reclaimed by a janitor when unreferenced.

**Output files** — the other direction: files a run leaves in the execution folder, saved in the database with that execution. Choose them with the *Output files to keep* button of a flow: a file (`report.pdf`), a folder and all it contains (`out/`), or a pattern (`out/**/*.csv`), typed or ticked in the execution folder of the machine that runs the flow.
- Collected when the run ends, whether it succeeded or failed. A run that is stopped or times out saves nothing.
- Only the files written during the run are saved; the others are left out, and the logs (`[outputs] …`) say what was saved, missing or left out. When several runs share a folder at the same moment, each may pick up the other's files.
- Hidden files and `node_modules` must be named to be taken. `.env` files, the server's own `data/` and `certs/`, and anything reached through a link never are.
- Download them (one file, a folder or everything as a ZIP) and delete them from the execution list. They go with their execution when it is deleted. Same storage as artifacts, so identical files are stored once.
- Limits per execution: `ORCHESTRATOR_OUTPUT_MAX_FILES` and `ORCHESTRATOR_OUTPUT_MAX_MB`. Remote workers must run a version that has this feature.

**Scheduling** — Cron expressions, file-drop events (inbox watcher), and HTTP API triggers. All schedule types can be enabled/disabled without deletion, and can target a flow variant.

**Workers** — Remote agents self-register over HTTP. The orchestrator polls their status and dispatches script-type nodes to the assigned worker. Per-group **access policies** (allow/deny by role/user) gate who can run on a worker.

**MDM brick** — *Add node → integration → MDM* opens a panel in place of the canvas, with the generated code beside the settings. It guides a call to a subscribed MDM (Admin → MDM lists them: name, URL, and the Orchestrator secret holding an MDM API key):

1. **mode** — *Backend JS* (Node process on the server or the flow's worker, calls the MDM directly with the API key secret) or *Frontend JS* (runs in the browser from the editor through the `/mdm/connections/:id/proxy` relay, which uses the same key without showing it, in-process on the server during a flow run);
2. **MDM** and **action** — every operation of the MDM API, by family and searchable: golden records (upsert, bulk upsert, resolve, translate, read, search, lifecycle, cross-references, links, merge, governance…), people and rights (PnO import, logins, API keys), model, governance and events, knowledge graph, MCP, assistant, plus *Any API call* for the rest — with the entity picked from the MDM model. A run can be limited by a condition, repeated for each element of a list, and go on after an element in error;
3. **inputs** — each a fixed value (systems, states and relations offered from the model) or a JS expression over `item`; the upsert attribute mapping is prefilled from the entity's representation in the source system; optionally once per element of an input list;
4. **output** — the golden record, the golden id, the translated local id, the raw answer, the input enriched with `_mdm`, or a custom expression.

The brick is an ordinary `jsbackend` / `javascript` node whose code is generated from `data.mdm`, so it runs, versions and dispatches like any code node. The code stays editable (✎); ⚙ (or a double-click) reopens the settings, which notice hand edits and ask before regenerating over them.

**Playwright brick** — *Add node → integration → Playwright* opens the same kind of panel to drive a real browser. Once the node exists, a switch in the panel header goes between *Settings*, *Page JS* (the scripts evaluated in the page, picked from a list and edited with a formatter) and *Code*:

1. **browser & URL** — the page (a value, a JS expression over `item`, or a secret), a starting template (evaluate JS, scrape a list, log in, capture API calls, screenshot/PDF, download…), the browser (Edge, Chrome, Playwright's Chromium/Firefox/WebKit, an executable, or an already running one over CDP), optionally once per element of an input list;
2. **session** — timeouts, blocked resources, persistent profile or session file, HTTP and Kerberos/NTLM authentication, headers, device/locale/geolocation emulation, proxy, launch arguments, and diagnostics (screenshot on failure, trace, HAR, video);
3. **steps** — an ordered list of navigation, interaction, waiting, extraction (evaluate JS, text, attributes, lists with pagination, tables…), file, network and control steps. Each may be conditional, optional, or have its own timeout, and may save its result in `data`. The *Playwright code* step covers the rest of the API;
4. **output** — everything saved, one value, the enriched input, the page text or HTML, or a custom expression.

The brick is a `jsbackend` node generated from `data.playwright`: the code stays editable, exactly like the MDM brick. The browser runs on the server or on the flow's worker. Playwright itself is **embedded in the server and worker binaries** (extracted once to `<ORCHESTRATOR_WORK_DIR>/.playwright-runtime`); the browser is not, so the machine needs Edge, Chrome, or `ORCHESTRATOR_BROWSER_PATH`.

**Secrets** — AES-256-GCM encrypted values. Referenced in node code as `${{ secrets.NAME }}`. Resolved server-side immediately before execution.

**RBAC** — Three roles: `admin` (full access), `operator` (run flows, manage schedules), `viewer` (read-only).

**Language and first steps** — the interface is in English and French (**Settings**, all roles: automatic, English, Français), saved in the browser. The home page lists the first steps and points at the control to use on each page; **Help** (or `?`) explains the current page. To add a text, write `tr('English text')` and add the same key to `client/src/fr.ts`; a missing key shows its English.

## Shared interface

Orchestrator and the MDM look and behave the same. These files of `client/src` are **identical in both repositories**: `shell.css`, `components/{Shell,Dialog,feedback,Skeleton,Guide,Preferences}.tsx`, `utils/{cronText,failureReason}.ts`. Copy any change to the other one; `server/tests/sharedShell.test.ts` checks it when both repositories are on the machine.

## Data Files

In NeDB mode, data is stored as append-only JSON files in `<WORK_DIR>/data/`:

```
flows.db          executions.db     schedules.db
workers.db        worker_jobs.db    users.db
secrets.db        sessions.db       roles.db
trigger_tokens.db flow_versions.db
git_objects.db    git_refs.db                       # per-flow git repos
artifact_blobs.db artifact_chunks.db                # content-addressed artifacts
```

Back these up before upgrades. They are plain-text and human-readable. In MongoDB mode (`MONGO_URI` set) the same collections live in Mongo instead, with object/artifact bytes stored as `BinData`.
