# AGENTS.md — Engineering, Architecture & Hackathon Contract

## 1. Project Overview

We are building a **100% Local, VAD-Controlled Voice POS & Shift Co-Pilot** desktop application for small restaurants.

- **Core Product:** Hands-free voice order taking, sale closing, and quick menu/sales operations paired with an associative local AI memory layer that captures reminders, shift handoff notes, vendor complaints, and regular guest preferences across shifts—running completely offline on the restaurant machine with zero external cloud dependencies.
- **Tech Stack (100% Local, Electron-Only — No Separate Backend):**
  - **Desktop Shell:** Electron (React + TypeScript renderer, Chromium audio capture + local VAD + system notifications).
  - **Application Core:** All business logic runs inside Electron, in a dedicated **Electron `utilityProcess`** ("core process") spawned by the main process. There is **no** HTTP/WebSocket server, **no** Bun runtime, and **no** listening ports owned by the app.
  - **Primary Transactional Database:** Embedded **SQLite** via `better-sqlite3` (file `./data/pos.sqlite`, WAL mode) for orders, order items, payments, menu items, pricing, and exact stock ledgers. Scales comfortably to tens/hundreds of millions of rows with proper indexing.
  - **Agent Memory Layer:** Relate by Neo4j (`@relate/relate`, `./data/memory.rl` in single-file mode) for episodic and relational agent memory.
  - **Local Voice & AI Orchestration:**
    - Local VAD (Silero VAD) in the renderer for speech turn detection and barge-in.
    - Local STT (e.g., `whisper.cpp` / local Whisper) and local TTS (e.g., Piper / native OS speech synthesis), invoked from the core process.
    - Vercel AI SDK (`ai`, `zod`) running in the core process, connected to a local inference runtime (e.g., Ollama / `llama.cpp` server on `127.0.0.1`, or in-process `node-llama-cpp`) for typed tool calling and structured extraction. The inference runtime is a model engine only—it never contains app logic.

### Process Model

```text
Renderer (React, sandboxed)
   │  window.posDesktop.*  (typed contextBridge API)
   ▼
Preload ──ipcRenderer.invoke──► Main process (window, lifecycle, IPC router, zod validation, notifications)
                                   │  MessagePort (typed, zod-validated messages)
                                   ▼
                                Core utilityProcess
                                   ├── SQLite (better-sqlite3) → ./data/pos.sqlite
                                   ├── Relate (@relate/relate)  → ./data/memory.rl
                                   ├── AI SDK agent + zod tools
                                   └── STT / TTS adapters
```

- The core process is the **only** place that opens `./data/pos.sqlite` and `./data/memory.rl`.
- Heavy work (SQL queries, Cypher, STT, LLM calls) **never** runs on the Electron main process thread, so the UI never freezes.

---

## 2. Hard Architectural Boundaries (Never Violate)

### A. 100% Local-First Execution (No Backend, No Cloud)

- **Zero Cloud Runtime Dependencies:** Do NOT wire up external cloud voice WebSockets, remote SaaS backends, or mandatory cloud LLM endpoints. Every component—Electron UI, core process, SQLite, Relate (`./data/memory.rl`), VAD, STT, TTS, and LLM tool routing—must run locally on the host machine.
- **No Separate Backend Server:** Do NOT add Bun, Express, Fastify, `http.createServer`, or any other local API server. All communication is Electron IPC (`ipcMain`/`contextBridge`) and `MessagePort` between main and the core `utilityProcess`.
- **Headless / Mic-Less Fallback:** Always provide a text command bar alongside the live VAD microphone controls in the UI, and ensure the app boots cleanly, displays seeded POS state, and executes read-only Cypher queries against `./data/memory.rl` even if local STT/LLM binaries are not yet running.

### B. SQLite vs. Relate (`./data/memory.rl`) Data Boundary

Keep strict separation of concerns between the two local stores:

- **SQLite (`./data/pos.sqlite`) owns hard transactional data ONLY:**
  - `orders`, `order_items`, `payments`, `menu_items`, `inventory_ledger`.
  - Anything involving money, receipts, tax, or exact SKU counts belongs in SQLite.
- **Relate (`./data/memory.rl`) owns the AI agent's relational memory ONLY:**
  - `:Reminder` (follow-up tasks, due timestamps, status)
  - `:Note` (shift handoffs, vendor delivery issues, equipment warnings, SOPs)
  - `:Guest` (regulars, allergies, seating/drink preferences, service recovery context)
  - `:Staff` (who logged a note, who a reminder is assigned to)
  - `:Topic` (`Suppliers`, `Kitchen`, `FrontOfHouse`, `Inventory`, `VIP`)
  - Relationships: `[:LOGGED]`, `[:ASSIGNED_TO]`, `[:ABOUT]`, `[:MENTIONS]`, `[:TRIGGERS]`, `[:FOLLOWS_UP]`.
- **NEVER** use Relate as the primary POS order ledger, and **NEVER** store raw audio blobs or giant unparsed transcripts inside Relate node properties or SQLite rows.

### C. SQLite Rules (Millions of Records)

- **Single Owner:** Only `desktop/src/core/db/sqlite.ts` opens `./data/pos.sqlite`. Never open it from the renderer or the main process.
- **Mandatory PRAGMAs on open:** `journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `temp_store = MEMORY`, and a sized `cache_size` (e.g., `-64000`).
- **Money as Integers:** Store all amounts as `INTEGER` minor units (e.g., `total_cents`). **Never** use `REAL` for money, tax, or quantities that must be exact.
- **Explicit Transactions:** Every order + item + inventory-ledger mutation runs inside a single `db.transaction(...)`.
- **Prepared Statements Only:** Use cached `db.prepare(...)` statements with bound parameters. Never concatenate user or speech input into SQL.
- **Index the Hot Paths:** At minimum `orders(created_at)`, `orders(status, created_at)`, `order_items(order_id)`, `payments(order_id)`, `inventory_ledger(menu_item_id, created_at)`.
- **Pre-Aggregate, Don't Scan:** Maintain rollup tables (e.g., `daily_sales`, `stock_levels`) updated in the same transaction, so shift summaries never full-scan millions of rows.
- **Paginate Everything:** All list queries use keyset pagination (`WHERE id < ? ORDER BY id DESC LIMIT ?`), never unbounded `SELECT *` or large `OFFSET`.
- **Versioned Migrations:** Schema changes go through numbered migrations tracked via `PRAGMA user_version`.
- **Shutdown:** Run `PRAGMA optimize` and `PRAGMA wal_checkpoint(TRUNCATE)` before closing.

### D. Relate Single-Writer & Persistence Rules

- **Single-File Mode Only:** Always open `./data/memory.rl` as a persistent file—**never** `:memory:` in production or default runs.
- **Single-Writer Queue:** Only **one** module (`desktop/src/core/memory/relateClient.ts`) may own write access to `./data/memory.rl`. Serialize all write queries through an async queue/mutex to prevent `.relate.lock` / `.relate.writer` collisions.
- **Parameterized Cypher Only:** Always pass user/speech values via `$param` bindings. Never interpolate raw speech transcripts into Cypher query strings.
- **Idempotent Entities & Bounded Reads:** Use `MERGE` for shared entities (`Guest`, `Staff`, `Topic`) and `CREATE` for timestamped events (`Note`, `Reminder`). Always bound read queries with `LIMIT`.

### E. Electron Process Boundary

- **Renderer:** UI, audio capture, and VAD only. No Node APIs, no database access, no AI SDK calls.
- **Preload:** Thin, typed `contextBridge` surface only.
- **Main process:** Window management, app lifecycle, IPC routing + `zod` validation, notifications, and spawning/supervising the core `utilityProcess`. No SQL, no Cypher, no LLM calls.
- **Core `utilityProcess`:** All business logic, SQLite, Relate, AI SDK tools, STT/TTS. Must never import `electron` renderer/window APIs.
- Main forwards validated requests to the core over a `MessagePort`; the core replies with typed results (`{ ok: true, data } | { ok: false, error }`) defined in `shared/`.

---

## 3. Local Voice Pipeline (VAD -> STT -> Agent -> TTS) Rules

- **Explicit State Machine:** Enforce clear voice states in the UI and audio controller: `IDLE` -> `LISTENING` -> `TRANSCRIBING` -> `THINKING` -> `SPEAKING`.
- **Debounce & Silence Hangover:** Ignore short non-speech bursts under `250ms` (kitchen clatter, coughs) and wait `600ms–800ms` of silence before finalizing a speech turn into local STT.
- **Barge-In Support:** If local VAD detects active speech while TTS is playing (`SPEAKING`), immediately cancel local audio playback and transition back to `LISTENING`.
- **Audio Transport:** Send finalized speech segments from renderer to core as PCM `ArrayBuffer`s over IPC/`MessagePort` (transferable). Never persist raw audio to SQLite or Relate.
- **Memory Budget:** Favor lightweight quantized local models (e.g., `whisper-tiny.en`/`base.en` and 1.5B–3B tool-calling GGUF/Ollama models) so VAD, STT, LLM, SQLite, Relate, and Electron run comfortably together in RAM.
- **Safety Confirmation:** Require explicit verbal or UI confirmation before executing destructive or high-impact mutations (voiding an order, deleting a reminder, or overwriting a guest allergy note).

---

## 4. Vercel AI SDK & Tool Orchestration Rules

- **Runs in the Core Process Only:** The AI SDK agent and all tools live in `desktop/src/core/ai/`.
- **No Raw SQL or Raw Cypher Generation by the LLM:** Expose narrow, well-documented `tool()` definitions validated with `zod`:
  - POS tools (SQLite): `createPosOrder`, `closePosOrder`, `toggleMenuItemAvailability`, `getShiftSalesSummary`.
  - Memory tools (Relate `./data/memory.rl`): `logShiftNote`, `createReminder`, `completeReminder`, `upsertGuestMemory`, `recallShiftBriefing`, `queryEntityHistory`.
- **Deterministic Normalization:** Resolve relative time phrases (_"tomorrow at 8 AM"_, _"in 2 hours"_, _"tonight's closing"_) in core TypeScript utilities before writing timestamps to SQLite or Relate.
- **Context-First Order Flow:** When taking an order mentioning a guest name, check Relate (`:Guest`) for allergies, preferences, or service recovery notes before finalizing the response.

---

## 5. Strict TypeScript & Anti-Type-Cheating Rules (MANDATORY)

Maintain strict end-to-end type safety across `shared/` and `desktop/` (main, preload, core, renderer). **Type-cheating is strictly forbidden:**

1. **NO `any`:** Never use `: any`, `as any`, or `Array<any>`. Use `unknown` at external boundaries (STT output, SQLite rows, Relate JSON rows, IPC/MessagePort payloads, local LLM responses) and narrow with `zod` schemas or explicit type guards.
2. **NO `@ts-ignore`, `@ts-expect-error`, or `@ts-nocheck`:** Fix the underlying type mismatch properly instead of suppressing compiler errors.
3. **NO Blind Type Assertions (`as Foo`) on External Data:** Never cast `JSON.parse(...)`, database rows, or IPC payloads with `as MyType`. Parse and validate them with `zod` (`schema.parse(...)` or `schema.safeParse(...)`).
4. **NO Non-Null Assertions (`!`) to Silence Undefined Checks:** Handle `null` and `undefined` explicitly with guards, early returns, or fallback defaults.
5. **NO Empty Catch Blocks or Swallowed Errors:** Every `catch (err: unknown)` block must narrow `err instanceof Error`, log structured context, and return a typed error result.
6. **NO Type Duplication Across Boundaries:** Share all IPC/MessagePort contracts, domain entities, and tool schemas from `shared/` (`zod` schemas + `z.infer<typeof ...>`).
7. **Strict Compiler Flags:** `tsconfig.json` must keep `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`, and `"noImplicitReturns": true` enabled at all times.

---

## 6. Official Relate Setup & Agent Skill (Execute First)

Before writing graph code, ensure Relate and its official agent skill are installed so you use exact Cypher syntax and safe flags:

1. **Install Relate CLI (if missing):**
   - macOS/Linux: `curl -sSfL https://relatedb.ai/install.sh | bash`
   - Windows (PowerShell): `irm https://relatedb.ai/install.ps1 | iex`
   - Verify with `relate --version`.
2. **Install the Relate Agent Skill:**
   - Run `relate skill install` and read the installed `SKILL.md`, or run `relate agent-context` for the command reference of the installed version.
   - Reference docs index: `https://relatedb.ai/docs/llms.txt` (append `.md` to any docs URL for plain markdown).
3. **In-Process Package:**
   - Install `@relate/relate` in `desktop/` (`npm install @relate/relate`) for embedded single-file queries against `./data/memory.rl` from the core process.
   - **Never** delete or wipe an existing `./data/memory.rl` without explicit user approval.

---

## 7. Electron Engineering Standards

### A. Security & Window Standards

- **Mandatory `BrowserWindow` WebPreferences:**
  - `contextIsolation: true` (never disable)
  - `nodeIntegration: false` (never enable in renderer)
  - `sandbox: true`
  - `webSecurity: true`
- **Minimal `contextBridge` Preload (`desktop/src/preload/index.ts`):**
  - Never expose raw `ipcRenderer.send` or `ipcRenderer.invoke` to `window`.
  - Expose only narrow, typed methods (e.g., `window.posDesktop.createOrder(...)`, `window.posDesktop.runVoiceTurn(...)`, `window.posDesktop.showNotification(...)`) and validate every IPC channel and payload in `main/` with `zod`.
- **Navigation & CSP:**
  - Block arbitrary external navigation via `will-navigate` and `setWindowOpenHandler`, and enforce a strict Content Security Policy (CSP) without `unsafe-eval`.

### B. Core `utilityProcess` Standards

- **Spawn & Supervise:** Main spawns the core with `utilityProcess.fork(...)` using an explicit allowlisted `env` object, forwards stdout/stderr to structured logs, and restarts it with backoff if it crashes.
- **Typed Messaging:** One `MessageChannelMain` between main and core. Every message carries a `type` + `requestId` and is validated with `zod` on both sides.
- **Native Modules:** `better-sqlite3` (and any native STT/LLM addons) must be rebuilt for Electron's ABI via `@electron/rebuild` / `electron-builder install-app-deps`, and unpacked from ASAR (`asarUnpack`).
- **Config:** Load configuration from `.env` (dev) or app settings (packaged) and validate with `zod` at core startup.
- **Graceful Shutdown:** On `before-quit`, main sends a `shutdown` message; the core checkpoints and closes SQLite, flushes and closes the Relate handle (`db.close()`), then exits. Main waits (with timeout) before quitting so `./data/memory.rl` and `./data/pos.sqlite` never leave stale locks.

### C. Data Directory

- **Dev & judge runs:** data lives in `./data/` at the repo root (`./data/pos.sqlite`, `./data/memory.rl`).
- **Packaged builds:** data lives in `app.getPath('userData')/data/`; on first launch, copy the bundled seeded `memory.rl` there if missing. Allow override via `POS_DATA_DIR`.

---

## 8. Clean Electron Codebase Guide (MANDATORY)

Sources: Electron Security Checklist, Electron Performance guide, Electron `utilityProcess` / `MessagePort` docs, electron-vite conventions, and clean-code principles (SRP, DIP, small functions, wrap boundaries). Apply these on every change and leave the code cleaner than you found it.

### A. Toolchain

- **Build:** `electron-vite` with four entries: `main`, `preload`, `renderer`, and `core` (the `utilityProcess` entry, built as an extra main-side input). Package with `electron-builder` (`asarUnpack` native modules).
- **Per-process tsconfigs:** `tsconfig.node.json` (main + core + preload, Node types, **no DOM lib**) and `tsconfig.web.json` (renderer, DOM lib, **no Node types**). Both extend one strict base config (see §5.7). The compiler itself must reject `fs` in the renderer and `document` in the core.
- **Lint & format:** ESLint flat config with `typescript-eslint` `strictTypeChecked` + `stylisticTypeChecked`, `eslint-plugin-react-hooks`, and an import-boundary rule (`eslint-plugin-boundaries` or `dependency-cruiser`) enforcing §8.B. Prettier for formatting. Lint errors fail CI.
- **Required scripts:** `dev`, `build`, `typecheck`, `lint`, `test`, `test:e2e`, `seed`, `rebuild` (native modules for Electron's ABI). A change is not done until `typecheck`, `lint`, and `test` pass.

### B. Dependency Rules (enforced by lint)

| Layer | May import | Must NEVER import |
|---|---|---|
| `shared/` | `zod` only | `electron`, Node built-ins, React, anything in `desktop/` |
| `renderer/` | `shared/`, React, browser APIs | `electron`, Node built-ins, `core/`, `main/`, DB/AI packages |
| `preload/` | `electron` (`contextBridge`, `ipcRenderer`), `shared/` | `core/`, `main/`, Node `fs`/`child_process` |
| `main/` | `electron`, `shared/`, Node built-ins | `core/` source, `better-sqlite3`, `@relate/relate`, `ai` |
| `core/` | `shared/`, Node built-ins, `better-sqlite3`, `@relate/relate`, `ai` | `BrowserWindow`, `ipcMain`, renderer code, React |

Inside `core/`, dependencies point inward: `handlers -> services -> repos/adapters`, and pure `domain` code imports nothing with I/O.

### C. Core Process Architecture (Clean Layers)

- **Composition root:** `core/index.ts` is the only place that constructs objects (opens SQLite, opens Relate, creates the LLM client, builds repos and services, and wires them together). No module creates its own dependencies or uses module-level singletons for I/O (Dependency Injection via constructor/factory parameters).
- **Domain (`core/pos/domain/`, `core/shared/time.ts`):** Pure functions only: pricing, tax, totals in cents, order state transitions, relative-time normalization. No SQLite, Relate, clock, or randomness. Inject `now()` and ID generators so tests are deterministic.
- **Repositories (`*.repo.ts`):** The only code that writes SQL (SQLite repos) or Cypher (memory repos). They return validated domain types (zod-parsed rows), never raw rows or driver objects.
- **Services (`*.service.ts`):** One use case per method (`createOrder`, `closeOrder`, `logShiftNote`), orchestrating domain + repos + transactions. Services are what AI tools and IPC handlers call; tools and handlers contain **no** business logic.
- **Adapters (`voice/`, `ai/`):** Wrap every third-party engine (Whisper, Piper, Ollama/`node-llama-cpp`, Relate) behind a small interface defined by us (e.g., `SpeechToText.transcribe(pcm): Promise<Result<Transcript>>`). Swapping an engine must touch only its adapter.
- **Dispatcher (`core/handlers.ts`):** A typed map of `requestType -> handler`, checked for exhaustiveness at compile time. No `switch` with a silent `default`.
- **Lazy heavy modules:** Load the STT model and LLM client on first use, not at core startup, so the POS is usable within seconds of launch.

### D. Typed IPC Contract (Single Source of Truth)

- **One contract file:** `shared/src/ipc.ts` defines every channel as `{ input: ZodSchema, output: ZodSchema }`. Channel names are namespaced constants (`orders:create`, `memory:recallBriefing`, `voice:runTurn`); never inline string literals elsewhere.
- **Preload derives from the contract:** the `window.posDesktop` API type is inferred from the contract, so adding a channel is a single-file change plus a handler.
- **Main router:** For every `ipcMain.handle`, (1) verify the sender (`event.senderFrame` origin equals the app origin, parsed with `new URL(...)`, not a string prefix match), (2) `safeParse` the input, (3) forward to core with a `requestId` and a timeout, (4) `safeParse` the core reply before returning it.
- **Push events (core -> renderer):** e.g., reminder due, voice state changes. Expose them as typed subscription functions from preload that return an `unsubscribe()` function. Never expose `ipcRenderer.on` itself.
- **Async only:** Never use `ipcRenderer.sendSync`, `@electron/remote`, or synchronous IPC of any kind.
- **Payloads are plain data:** structured-clone-safe objects only; audio as transferable `ArrayBuffer`. No class instances, functions, or driver handles across processes.
- **Uniform results:** every call resolves to `Result<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } }`, where `ErrorCode` is a shared zod enum. The renderer never sees stack traces.

### E. Main Process (Thin Orchestrator)

Split `main/` into small single-purpose modules: `index.ts` (lifecycle only), `window.ts` (BrowserWindow factory), `security.ts` (CSP, navigation guards, permission handler, protocol), `ipcRouter.ts`, `coreSupervisor.ts` (fork, health ping, restart with exponential backoff, graceful shutdown), `notifications.ts`. Each file has one reason to change. No file in `main/` should exceed ~200 lines.

### F. Security Hardening (in addition to §7.A)

- **Custom protocol:** Serve the packaged renderer from a privileged custom scheme (e.g., `app://pos`) via `protocol.handle`, not `file://`, so origin checks are meaningful.
- **Permissions:** `session.setPermissionRequestHandler` and `setPermissionCheckHandler` grant **only** `media` (microphone, audio only) and `notifications` for the app origin; deny everything else.
- **External links:** `shell.openExternal` only for allowlisted `https:` URLs; never pass renderer-supplied strings unchecked.
- **Electron Fuses** (`@electron/fuses` at package time): disable `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments`; enable `EnableEmbeddedAsarIntegrityValidation`, `OnlyLoadAppFromAsar`, and `EnableCookieEncryption`.
- **Keep Electron current:** stay on a supported Electron major and update promptly for Chromium security fixes.

### G. Renderer (React) Structure

- **Feature folders:** `renderer/src/features/{orders,menu,shift,memory,voice}/`, each with `components/`, `hooks/`, and a feature `index.ts`. Shared UI primitives in `renderer/src/ui/`.
- **API layer:** Components never call `window.posDesktop` directly. Wrap each call in a hook under `renderer/src/api/` (TanStack Query for reads/mutations and cache invalidation).
- **Presentational vs container:** Components that render don't fetch; hooks that fetch don't render.
- **Voice state machine:** Implement `IDLE -> LISTENING -> TRANSCRIBING -> THINKING -> SPEAKING` as one explicit, typed reducer (or XState machine) in `features/voice/`. Illegal transitions are unrepresentable.
- **Audio off the main thread:** VAD/audio processing runs in an `AudioWorklet` or Web Worker, never in React render code.
- **Large lists:** Virtualize long tables (orders history, ledger) with TanStack Virtual and fetch via keyset pagination (§2.C).

### H. Errors & Logging

- **Throw inside, return `Result` at boundaries:** Domain/services may throw typed errors (`DomainError` subclasses with a `code`); handlers catch them and convert to `Result`. Never let an exception cross a process boundary unconverted.
- **Structured logging:** One scoped logger per process (`electron-log` or `pino`) with `{ process, module, requestId }` fields. Logs go to `app.getPath('logs')`.
- **Privacy:** Never log full transcripts, guest allergy details, or payment data at `info` level; log IDs and lengths instead.
- **Crash handling:** Handle `utilityProcess` `exit` and `app.on('child-process-gone')`; surface a non-blocking UI banner while the core restarts.

### I. Testing Strategy

- **Unit (Vitest):** All `domain/` and `services/` code, with fakes for repos and adapters. Fast, independent, deterministic (injected clock/IDs). One concept per test.
- **Integration (Vitest, Node):** Repos against a temporary SQLite file with migrations applied, and against a temporary Relate file (tests may use a temp path; never the committed `./data/memory.rl`).
- **Contract tests:** Every IPC channel's input/output schemas round-trip valid samples and reject invalid ones.
- **E2E (Playwright `_electron`):** Launch the built app, place an order through the text command bar, close it, and verify the shift summary and a Cypher briefing render. Runs without microphone, STT, or LLM (headless fallback, §2.A).

### J. Code Style & Clean-Code Conventions

- **Naming:** Intention-revealing names; verbs for functions (`closeOrder`), nouns for types (`OrderLine`); one word per concept (always `order`, never mixing `ticket`/`check`). Files: `camelCase.ts`; React components: `PascalCase.tsx`.
- **Small units:** Functions do one thing at one level of abstraction (aim for under 30 lines, at most 3 parameters; use an options object beyond that). No boolean flag parameters; split into two functions.
- **Command–query separation:** A function either changes state or returns data, not both (except explicit `create*` returning the new ID).
- **Named exports only;** no default exports; no barrel files that cross process boundaries.
- **No dead code:** Delete commented-out code and unused exports. Comments explain *why*, never *what*.
- **No magic values:** Timeouts, VAD thresholds, and limits live in validated config or named constants.
- **Immutability by default:** `readonly` properties and `ReadonlyArray` for domain types; never mutate function arguments.

---

## 9. Hackathon Submission & Judge Reproducibility Requirements (MANDATORY)

Every commit must maintain full compliance with the **Relate by Neo4j Hackathon** rules:

1. **Committed Persistent Store (`./data/memory.rl`):**
   - `./data/memory.rl` must be committed to Git with realistic, non-empty restaurant memory nodes (`:Note`, `:Reminder`, `:Guest`, `:Staff`, `:Topic`) and multi-hop relationships (`[:ABOUT]`, `[:TRIGGERS]`, `[:FOLLOWS_UP]`, `[:LOGGED]`, `[:MENTIONS]`).
   - `./data/pos.sqlite` is created and seeded idempotently on first boot (or via `npm run seed`).
   - Ignore transient artifacts in `.gitignore` (`data/*.lock`, `data/*.wal`, `data/*.sqlite-wal`, `data/*.sqlite-shm`) while keeping `data/memory.rl` tracked and cleanly flushed on shutdown.
2. **Exact Required `README.md` Template:**
   Keep `README.md` structured with these exact mandatory headings so judges can clone, run, and inspect without asking questions:
   - `# <Project Name>` + one-line pitch
   - `## Use case` (what problem it solves and what connects to what)
   - `## How it uses Relate` (`Mode: single file`, why single-file mode was chosen, and what the graph models)
   - `## Setup and run` (prerequisites, install steps, seed/run commands, and exact Cypher queries returning non-empty results on first run)
   - `## Where the data lives` (explicit path: `./data/memory.rl`)
3. **GitHub Topic Tag & Open-Source License:**
   - Ensure the public repository has an open-source license (`MIT` or `Apache-2.0`) and remind the user to add the mandatory **`relate`** topic (and **`relate-neo4j-hackathon`**) under **About -> Topics** on GitHub.
4. **Disclosures:**
   - Document local setup and optional overrides in `.env.example`, and list AI coding tools and open-source libraries used in `README.md`.

---

## 10. Repository Layout

```text
/
├── AGENTS.md                   # This engineering & hackathon contract
├── README.md                   # Official hackathon template + Cypher examples
├── LICENSE                     # MIT or Apache-2.0
├── .env.example                # Data dir, local LLM/STT paths, Relate path
├── data/
│   ├── memory.rl               # Committed persistent Relate graph store
│   └── pos.sqlite              # Local POS database (generated, not committed)
├── shared/
│   └── src/
│       ├── schemas.ts          # Shared Zod schemas (POS, Memory, Voice domain entities)
│       ├── ipc.ts              # IPC contract: channel -> { input, output } zod schemas
│       ├── coreMessages.ts     # Main <-> core MessagePort message schemas (type + requestId)
│       ├── result.ts           # Result<T> + shared ErrorCode enum
│       └── types.ts            # Inferred TypeScript types (z.infer<...>)
└── desktop/                    # Single Electron app — all logic lives here
    ├── electron.vite.config.ts # main / preload / renderer / core entries
    ├── electron-builder.yml    # Packaging, asarUnpack, fuses hook
    ├── tsconfig.node.json      # main + core + preload (no DOM)
    ├── tsconfig.web.json       # renderer (no Node)
    ├── e2e/                    # Playwright _electron tests
    └── src/
        ├── main/               # Thin orchestrator (§8.E)
        │   ├── index.ts        # App lifecycle only
        │   ├── window.ts       # BrowserWindow factory (secure webPreferences)
        │   ├── security.ts     # CSP, protocol, navigation guards, permissions
        │   ├── ipcRouter.ts    # Sender check + zod validation + forward to core
        │   ├── coreSupervisor.ts # utilityProcess fork, health, restart, shutdown
        │   └── notifications.ts
        ├── preload/
        │   └── index.ts        # window.posDesktop derived from shared/ipc.ts
        ├── renderer/
        │   └── src/
        │       ├── api/        # Hooks wrapping window.posDesktop (TanStack Query)
        │       ├── features/   # orders, menu, shift, memory, voice (state machine, VAD worklet)
        │       └── ui/         # Shared presentational primitives
        └── core/               # utilityProcess: all business logic
            ├── index.ts        # Composition root + MessagePort entry + graceful shutdown
            ├── handlers.ts     # Exhaustive requestType -> service map
            ├── config.ts       # zod-validated config
            ├── logger.ts       # Scoped structured logger
            ├── shared/
            │   └── time.ts     # Pure relative-time normalization (injected clock)
            ├── db/
            │   ├── sqlite.ts   # better-sqlite3 owner, PRAGMAs, prepared statements, transactions
            │   ├── migrations/ # Numbered schema migrations (PRAGMA user_version)
            │   └── seedPos.ts  # Idempotent POS seed script
            ├── pos/
            │   ├── domain/     # Pure pricing, tax, totals, order state transitions
            │   ├── orders.repo.ts / orders.service.ts
            │   ├── menu.repo.ts / menu.service.ts
            │   └── shift.repo.ts / shift.service.ts
            ├── memory/
            │   ├── relateClient.ts # Single-writer Relate wrapper & async queue
            │   ├── queries.ts      # Parameterized Cypher queries
            │   ├── memory.repo.ts / memory.service.ts
            │   └── seedMemory.ts   # Idempotent MERGE seed script for memory.rl
            ├── voice/
            │   ├── stt.ts      # SpeechToText adapter (local Whisper)
            │   └── tts.ts      # TextToSpeech adapter (local TTS)
            └── ai/
                ├── agent.ts    # Local AI SDK orchestration (lazy-loaded)
                └── tools.ts    # Thin zod tools calling services (no business logic)
```
