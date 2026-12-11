# Nami — Connected Voice POS & Shift Co-Pilot for Retail & Mini-Markets

Hands-free voice & AI chat POS desktop application for independent retail shops, grocery mini-markets, and convenience stores that pairs exact integer-cent checkout, SKU/barcode scanning, inventory restock ledgers, and 80mm thermal receipts with an embedded **Relate by Neo4j** (`./data/memory.rl`) knowledge graph so Nami remembers critical context about the owner, store policies, distributors, shift handoffs, and regular shopper preferences across shifts—and proactively speaks reminders out loud when they come due without anyone needing to click the screen.

## App Preview

![Nami POS & Customer Checkout](desktop/public/maya%20pos.png)

| AI Chat & Relate Memory | Live Dashboard |
| --- | --- |
| ![Nami Chat](desktop/public/maya%20chat.png) | ![Nami Dashboard](desktop/public/maya%20dashboard%20.png) |

| Inventory & SKU/Barcode Tracking | Sales, Customer & Cashier Ledger |
| --- | --- |
| ![Nami Inventory](desktop/public/maya%20inventory%20.png) | ![Nami Sales](desktop/public/maya%20sale.png) |

| Shift Tasks Board |
| --- |
| ![Nami Tasks Board](desktop/public/maya%20tax%20manager%20.png) |

---

## Use case

> **Think of Nami’s memory like replacing every loose sticky note around the cash register with a smart manager’s notebook that connects the dots automatically.**

In a normal POS system, the computer only remembers **receipts and numbers** (what sold and for how much). Everything else—distributor shortages, warm dairy coolers, regular shopper preferences, or how you like your closing report—gets lost whenever shifts change.

Running a busy independent retail store or mini-market generates two completely different kinds of operational state:

1. **Hard transactional numbers** — POS orders, barcode/SKU scans, split payments (`Cash`, `Transfer`, `Card`, `Store Credit`), basis-point sales tax, stock deductions, restocks, and refunds.
2. **Connected institutional memory** — *Why did we switch dairy distributors last week, and when did it take effect versus when was Nami told? Which morning shipment was shorted by one case and triggered tomorrow's $38 credit reminder? What preferences or store credit does Sarah Jenkins have before we ring up her basket?*

### How Nami Manages Notes & Relationships (In Plain Manager Terms)

- **People, Distributors, and Shift Notes Linked Together**:
  When your store manager tells Nami (by voice or chat): *"Metro Beverage Distributors shorted us one case of cold brew—remind us tomorrow at 9 AM to check for the $38 credit"*, Nami doesn't dump text into a flat log. It connects:
  **Store Manager** → *logged* → **Delivery Shortage Note** → *mentions* → **Metro Beverage Distributors** → *triggers* → **9 AM Credit Reminder** → *assigned to* → **Owner**, linked back to the exact spoken or typed **Episode** where Nami learned it.
- **Updating Store Rules Without Losing History ("What Was True vs. What Was Believed")**:
  Retail stores change distributors, return policies, and shelf restock targets constantly. When you tell Nami *"From now on our primary dairy distributor is Ridgecrest Farms on Mondays at 7 AM"*, Nami closes the old rule on **two time axes** (*valid time* in the real world and *record time* when Nami learned it) and links the new rule via `[:SUPERSEDES]`. Nami always follows today's active rule while preserving full historical auditability.
- **Regular Shopper Memory at the Register**:
  If staff mention *"Sarah Jenkins"* while ringing up a basket, Nami traverses her `:Guest` profile before payment to surface **bagging/allergy notes**, **favorite SKUs**, and **pending store-credit recovery**.
- **Automatic Background Memory Capture (Zero "Save Note" Button)**:
  Whether you type in **Chat** or speak to the **Voice Orb**, Nami's **Vercel AI SDK 7 `ToolLoopAgent` & Memory Manager** ([desktop/src/core/ai/memoryManager.ts](desktop/src/core/ai/memoryManager.ts)) automatically ignores routine POS chatter (*"Go to POS"*, *"Print receipt"*) while extracting durable owner preferences, supplier switches, VIP shopper notes, shift warnings, and reminders into `./data/memory.rl`. Long shift threads are compacted cleanly with AI SDK `pruneMessages`, `splitMessages`, and `createSummaryMessage`.
- **Hands-Free Proactive Spoken Reminders (Zero Click Required)**:
  When a timed `:Reminder` in `./data/memory.rl` reaches its `dueAt` timestamp (*"Remind me in 2 minutes to check up on my supplier"*), Nami's core watcher claims the due reminder atomically in Relate, syncs open reminders into the **Tasks** board, animates the floating Voice Orb into its speaking pose, plays a soft attention chime, and **speaks out loud automatically using Nami's Zoom voice without anyone clicking the orb**:
  > *"Hey, not to scare you, but you said I should remind you about something: Check up on supplier."*
- **100% Offline On-Device `"Hey Nami"` Wake Word (Owner + Staff Multi-Speaker Enrollment)**:
  No wake-word cloud API or external training needed. During **Onboarding Step 4** (or anytime in **Settings**), you and your staff record **8 to 15 quick takes** of *"Hey Nami"* directly on the store computer so Nami wakes up hands-free for your whole counter.

---

## On-Device `"Hey Nami"` Wake Word (openWakeWord ONNX)

Nami ships with a **100% local, offline wake-word engine** (~2.4 MB total) that runs entirely inside Electron's `core` `utilityProcess` via `onnxruntime-node`—zero cloud calls while idle and zero UI lag:

```mermaid
flowchart LR
  Mic["16 kHz Mic (AudioWorklet)"] -->|"Silence Gate (0% ONNX while quiet)"| Slicer["Utterance Slicer (250ms pre-roll, 1.6s clip)"]
  Slicer -->|"IPC wakeWord:execute"| Mel["melspectrogram.onnx (1.1 MB)"]
  Mel -->|"11 sliding 76x32 windows"| Emb["embedding_model.onnx (1.3 MB)"]
  Emb -->|"Silence-baseline-subtracted [11x96]"| DTW["Symmetric Sakoe-Chiba DTW vs 8–15 Enrolled Samples"]
  DTW -->|"Score >= Threshold"| Wake["Wake Chime -> Open Live Zoom Voice Session"]
```

### How It Works

1. **Bundled Frozen openWakeWord Models (`desktop/resources/models/`):**
   - [`melspectrogram.onnx`](desktop/resources/models/melspectrogram.onnx) (~1.1 MB) converts 16 kHz mono PCM16 audio into 32-band mel-spectrogram frames.
   - [`embedding_model.onnx`](desktop/resources/models/embedding_model.onnx) (~1.3 MB) extracts 11 sliding 96-dimensional speech-phonetic embeddings across a 1.6-second window, capturing the exact syllable progression **`"Hey" → "Na" → "mi"`**.
2. **8–15 Sample Multi-Speaker Enrollment (`Onboarding Step 4` & `Settings`):**
   - Record at least **8 baseline samples** (and up to **15 total** so cashiers and floor leads can add their voices too), with an editable speaker label (`Voice: Owner · Edit`).
   - Clips that are too quiet or shorter than `260ms` (counter clatter/coughs) are rejected automatically during capture.
   - Enrolled `[11 × 96]` L2-normalized phonetic templates are saved atomically to `./data/wake-word-profile.json` (Zod-validated).
3. **Low-CPU Standby Detection & Hands-Free Handoff:**
   - While idle, [`WakeWordUtteranceCapturer`](desktop/src/renderer/src/features/voice/wakeWordCapturer.ts) runs an off-thread 16 kHz `AudioWorklet` RMS gate—when the store is quiet, **zero** IPC messages and **zero** ONNX inferences run.
   - When speech is detected, [`WakeWordEngine`](desktop/src/core/voice/wakeWordEngine.ts) subtracts the ONNX model's resting silence activation vector and runs **symmetric Sakoe-Chiba banded Dynamic Time Warping (DTW, ±2 frames)** against all 8–15 enrolled owner & staff templates (`top-2` weighted blend).
   - Configurable sensitivity in **Settings** (*Strict* for noisy counters, *Balanced*, or *Sensitive* for quiet rooms). On match, standby releases the mic cleanly, plays a wake confirmation chime, and opens Nami's live Zoom Voice session hands-free.

---

## How it uses Relate

- **Mode**: **single file** (`./data/memory.rl`)
- **Why this mode**:
  - Nami is a 100% local-first Electron desktop application where one dedicated `core` `utilityProcess` ([desktop/src/core/memory/relateClient.ts](desktop/src/core/memory/relateClient.ts)) owns all graph reads and writes through a serialized single-writer async queue, `conn.setStatementTimeout(5_000)` (ADR-0692), typed `RelateError.retryable` conflict handling (ADR-0745), and explicit `begin()` / `commit()` + `db.checkpoint()` durability.
  - Packing WAL + snapshot into one portable `.rl` bundle makes backups, first-launch seeding, and hackathon judge inspection effortless (`./data/memory.rl` is committed directly in this repository) with zero server daemon or Docker setup.
- **What the graph models** (built directly on the official `relatedb.ai` [Model Agent Memory](https://relatedb.ai/docs/guides/agents/model-agent-memory/), [Bi-Temporal Facts](https://relatedb.ai/skills/relate-agent-memory/references/bitemporal.md), and [Tool-Call Provenance](https://relatedb.ai/skills/relate-agent-memory/references/provenance.md) standards):

```mermaid
flowchart LR
  Session["(:Session {id})"] -->|":HAS_CALL {ts}"| Call["(:ToolCall {session, seq, status})"]
  Call -->|":TOUCHED"| FactNew["(:Fact {slot, validFrom, validTo, recordedAt, closedAt, embedding})"]
  Call -->|":TOUCHED"| Reminder["(:Reminder {status, dueText, dueAt, spokenAt})"]
  FactNew -->|":FROM"| Episode["(:Episode {kind, at, text})"]
  FactNew -->|":SUPERSEDES"| FactOld["(:Fact {slot, validTo, closedAt})"]
  FactNew -->|":ABOUT"| Entity["(:Entity:Topic | :Supplier | :Business)"]
  Episode -->|":MENTIONS"| Entity
  Staff["(:Entity:Staff)"] -->|":LOGGED"| Note["(:Note {severity, shiftLabel})"]
  Note -->|":FROM"| Episode
  Note -->|":MENTIONS"| Supplier["(:Entity:Supplier)"]
  Note -->|":TRIGGERS"| Reminder
  Guest["(:Entity:Guest {allergies, preferences, vipTier})"] -->|":ABOUT"| VIP["(:Entity:Topic {name: 'VIP'})"]
```

### Relate 1.6.0 Schema, Constraints, Vector & Full-Text Indexes

- **Multi-Label `:Entity` Graph + Uniqueness & `NODE KEY` Constraints**:
  - `:Entity` (`entityKey` unique) — shared entity identity across `:Business`, `:Staff`, `:Topic`, `:Supplier`, and `:Guest`
  - `:Episode` (`id` unique) — every voice turn, chat turn, or tool call where Nami learned a fact, note, or reminder (`(:Fact)-[:FROM]->(:Episode)-[:MENTIONS]->(:Entity)`)
  - `:Fact` (`id` unique, range index on `slot`) — bi-temporal slot-versioned statements (`validFrom`, `validTo`, `recordedAt`, `closedAt` as native Cypher `datetime(...)` values + 16-dim `FLOAT32` `vector(...)` embeddings)
  - `:Note` (`id` unique) & `:Reminder` (`id` unique, range index on `status`, typed `dueAt` & `spokenAt` `datetime(...)` timestamps for proactive speech)
  - `:Session` (`id` unique) & `:ToolCall` (`REQUIRE (c.session, c.seq) IS NODE KEY`) + `:HAS_CALL` relationship property type & non-null constraints (`REQUIRE h.ts IS :: INTEGER`, `REQUIRE h.ts IS NOT NULL`) recording atomic `[:TOUCHED]` provenance in the same transaction as every write
- **Hybrid Vector + Full-Text Recall (`SEARCH ... IN (...) SCORE AS score`)**:
  - `VECTOR INDEX fact_embedding` on `:Fact(embedding) WITH [f.closedAt]` (`cosine`, 16-dim `FLOAT32` local semantic encoder) so `SEARCH f IN (VECTOR INDEX fact_embedding FOR $vector WHERE f.closedAt IS NULL LIMIT $k)` filters closed bi-temporal facts inside the index scan
  - `FULLTEXT INDEX` `fact_ft` (`:Fact`), `note_ft` (`:Note`), and `guest_ft` (`:Guest`)
  - Bounded quantified path traversal (`MATCH p = (cur:Fact)-[:SUPERSEDES]->{0,10}(old:Fact)`) and `COLLECT { ... }` subqueries

---

## Setup and run

### Prerequisites

- **Node.js 20+** and `npm`
- **Project `.env` keys** (copy `.env.example` to `.env`):
  - `ZOOM_API_KEY` — enables live bidirectional 16 kHz PCM voice and proactive spoken reminders.
  - `DEEPSEEK_API_KEY` (and optional `DEEPSEEK_MODEL`) or `OPENAI_API_KEY` — enables Nami AI Chat and post-turn structured Relate memory extraction.
  - *(No API key is required for the local openWakeWord `"Hey Nami"` ONNX engine or Relate `./data/memory.rl`.)*
- *(Optional, for CLI inspection)* **Relate CLI v1.6.0+**:
  - macOS / Linux: `curl -sSfL https://relatedb.ai/install.sh | bash`
  - Windows (PowerShell): `irm https://relatedb.ai/install.ps1 | iex`

### Install & Launch

```bash
# 1. Install workspace dependencies (includes embedded @relate/relate & onnxruntime-node)
npm install

# 2. (Optional) Seed demo retail inventory, sales, and Relate memory graph (./data/memory.rl)
#    Skip this step to start with a 100% empty store ($0 revenue, 0 products, unseeded graph).
npm run seed

# 3. Launch the Nami Electron desktop app
npm run dev
```

### Try Connected Memory & Hands-Free Spoken Reminders Inside Nami

Open the **Chat** tab (or click the floating **Voice Orb**) and try:

1. **Hands-Free Proactive Spoken Reminder (don't click the orb after sending!)**:
   > *"Remind me in 10 seconds to check the walk-in cooler temperature"*
   *(Wait 10 seconds hands-free—the Voice Orb wakes up on its own and says: "Hey, not to scare you, but you said I should remind you about something: check the walk-in cooler temperature.")*
2. **Connected Shift & Business Briefing**:
   > *"Give me my connected shift briefing and what you remember about my business"*
3. **Remember & Supersede a Business Fact (`[:SUPERSEDES]`)**:
   > *"Remember that our primary chicken and beef supplier switched to Ridgecrest Farms on Mondays and Thursdays at 7 AM"*
4. **Context-First Guest Allergy Recall During POS Ordering**:
   > *"Sell 1 Grilled Chicken Bowl for Sarah Jenkins on card"*

### Inspect `./data/memory.rl` Directly with the Relate CLI

*(Run while the Electron app is closed, since `.rl` single-file bundles enforce single-process access; `--read-only` guarantees zero mutations during inspection.)*

```bash
# 1. Store metadata, constraints & vector/fulltext index catalog
relate info --database ./data/memory.rl

# 2. Inspect bi-temporal facts, Episode provenance, and quantified [:SUPERSEDES] history
relate query --database ./data/memory.rl --read-only \
  "MATCH (cur:Fact) WHERE cur.closedAt IS NULL OPTIONAL MATCH (cur)-[:FROM]->(ep:Episode) RETURN cur.slot AS slot, cur.text AS currentFact, toString(cur.validFrom) AS validFrom, ep.kind AS learnedVia, COLLECT { MATCH (cur)-[:SUPERSEDES]->{1,5}(old:Fact) RETURN old.text } AS supersededHistory LIMIT 15"

# 3. Bi-temporal as-of audit: what was true on Dec 8 vs what Nami believed on Dec 8
relate query --database ./data/memory.rl --read-only \
  "MATCH (f:Fact {slot: 'supplier/primary-protein'}) WITH datetime('2026-12-08T12:00:00Z') AS t, collect(f) AS facts RETURN [x IN facts WHERE x.validFrom <= t AND (x.validTo IS NULL OR t < x.validTo) | x.text] AS trueOnDec8, [x IN facts WHERE x.recordedAt <= t AND (x.closedAt IS NULL OR t < x.closedAt) | x.text] AS believedOnDec8"

# 4. Inspect atomic ToolCall audit provenance (:Session)-[:HAS_CALL]->(:ToolCall)-[:TOUCHED]->(node)
relate query --database ./data/memory.rl --read-only \
  "MATCH (s:Session)-[h:HAS_CALL]->(c:ToolCall) RETURN c.seq AS seq, c.name AS tool, c.status AS status, c.ask AS ask, h.ts AS ts ORDER BY h.ts DESC LIMIT 10"

# 5. Traverse causal shift notes -> [:TRIGGERS] -> open reminders
relate query --database ./data/memory.rl --read-only \
  "MATCH (s:Staff)-[:LOGGED]->(n:Note)-[:TRIGGERS]->(r:Reminder {status: 'open'})-[:ABOUT]->(t:Topic) RETURN s.name AS staff, t.name AS topic, n.text AS shiftNote, r.text AS triggeredReminder, r.dueText AS due LIMIT 10"
```

### Quality Verification Suite

```bash
npm run lint:oxlint
npm run lint
npm run typecheck
npm test
npm run build
```

---

## Where the data lives

- **Persistent Relate single-file store**: [`./data/memory.rl`](data/memory.rl) (created fresh on boot, or pre-populated with retail demo data via `npm run seed`).
- **On-device wake-word voice templates**: `./data/wake-word-profile.json` (stores your 8–15 owner & staff `[11 × 96]` phonetic embeddings + sensitivity locally).
- **Bundled openWakeWord ONNX models**: [`desktop/resources/models/melspectrogram.onnx`](desktop/resources/models/melspectrogram.onnx), [`desktop/resources/models/embedding_model.onnx`](desktop/resources/models/embedding_model.onnx)
- **Local ONNX wake-word engine, DTW matcher & enrollment UI**: [`desktop/src/core/voice/wakeWordEngine.ts`](desktop/src/core/voice/wakeWordEngine.ts), [`desktop/src/core/voice/wakeWordMatcher.ts`](desktop/src/core/voice/wakeWordMatcher.ts), [`desktop/src/core/voice/wakeWordStore.ts`](desktop/src/core/voice/wakeWordStore.ts), [`desktop/src/renderer/src/features/voice/wakeWordCapturer.ts`](desktop/src/renderer/src/features/voice/wakeWordCapturer.ts), [`desktop/src/renderer/src/features/agent/hooks/useWakeWordStandby.ts`](desktop/src/renderer/src/features/agent/hooks/useWakeWordStandby.ts), [`desktop/src/renderer/src/features/voice/components/WakeWordEnrollmentPanel.tsx`](desktop/src/renderer/src/features/voice/components/WakeWordEnrollmentPanel.tsx)
- **Official-standard Relate Cypher client & 16-dim semantic vector encoder**: [`desktop/src/core/memory/relateClient.ts`](desktop/src/core/memory/relateClient.ts), [`desktop/src/core/memory/semanticVector.ts`](desktop/src/core/memory/semanticVector.ts)
- **Deterministic relative-time normalizer & proactive due-reminder watcher**: [`desktop/src/core/shared/time.ts`](desktop/src/core/shared/time.ts), [`desktop/src/core/index.ts`](desktop/src/core/index.ts), [`desktop/src/renderer/src/features/agent/hooks/useProactiveReminders.ts`](desktop/src/renderer/src/features/agent/hooks/useProactiveReminders.ts)
- **Vercel AI SDK 7 `ToolLoopAgent` & Memory Manager**: [`desktop/src/core/ai/personalAgent.ts`](desktop/src/core/ai/personalAgent.ts), [`desktop/src/core/ai/memoryManager.ts`](desktop/src/core/ai/memoryManager.ts)
- **AI SDK & Live Voice Relate memory tools**: [`desktop/src/core/ai/tools.ts`](desktop/src/core/ai/tools.ts), [`desktop/src/renderer/src/features/agent/voiceMemoryTools.ts`](desktop/src/renderer/src/features/agent/voiceMemoryTools.ts)
