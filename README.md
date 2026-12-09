# Maya — Connected Voice POS & Shift Co-Pilot for Restaurants

Hands-free voice & AI chat POS desktop application for small restaurants that pairs exact integer-cent checkout, inventory restock ledgers, and 80mm thermal receipts with an embedded **Relate by Neo4j** (`./data/memory.rl`) knowledge graph so Maya remembers critical context about the owner, business rules, suppliers, shift handoffs, and regular guest allergies across shifts—and proactively speaks reminders out loud when they come due without anyone needing to click the screen.

---

## Use case

> **Think of Maya’s memory like replacing every loose sticky note around the cash register with a smart manager’s notebook that connects the dots automatically.**

In a normal POS system, the computer only remembers **receipts and numbers** (what sold and for how much). Everything else—vendor mistakes, warm walk-in coolers, regular customer allergies, or how you like your closing report—gets lost whenever shifts change.

Running a busy independent restaurant generates two completely different kinds of operational state:

1. **Hard transactional numbers** — POS orders, split payments (`Cash`, `Transfer`, `Card`, `Store Credit`), basis-point sales tax, stock deductions, restocks, and refunds.
2. **Connected institutional memory** — *Why did we switch beef suppliers last week, and when did it take effect versus when was Maya told? Which morning delivery was shorted by one case and triggered tomorrow's $38 credit reminder? What severe allergy or booth preference does Sarah Jenkins have before we ring up her Grilled Chicken Bowl?*

### How Maya Manages Notes & Relationships (In Plain Manager Terms)

- **People, Places, and Shift Notes Linked Together**:
  When your morning chef tells Maya (by voice or chat): *"Oatside Roasters shorted us one case of oat milk—remind us tomorrow at 9 AM to check for the $38 credit"*, Maya doesn't dump text into a flat log. It connects:
  **Chef** → *logged* → **Delivery Shortage Note** → *mentions* → **Oatside Roasters** → *triggers* → **9 AM Credit Reminder** → *assigned to* → **Owner**, linked back to the exact spoken or typed **Episode** where Maya learned it.
- **Updating Business Rules Without Losing History ("What Was True vs. What Was Believed")**:
  Restaurants change suppliers, policies, and prep targets constantly. When you tell Maya *"From now on our primary beef supplier is Meadowbrook Farms on Mondays at 7 AM"*, Maya closes the old rule on **two time axes** (*valid time* in the real world and *record time* when Maya learned it) and links the new rule via `[:SUPERSEDES]`. Maya always follows today's active rule while preserving full historical auditability.
- **Guest Memory That Protects Service at the Register**:
  If staff mention *"Sarah Jenkins"* while ringing up an order, Maya traverses her `:Guest` profile before payment to surface **severe peanut & shellfish allergies**, **Booth #4 / Sparkling Yuzu no-ice preferences**, and **service-recovery comps**.
- **Automatic Background Memory Capture (Zero "Save Note" Button)**:
  Whether you type in **Chat** or speak to the **Voice Orb**, Maya's **Vercel AI SDK 7 `ToolLoopAgent` & Memory Manager** ([desktop/src/core/ai/memoryManager.ts](desktop/src/core/ai/memoryManager.ts)) automatically ignores routine POS chatter (*"Go to POS"*, *"Print receipt"*) while extracting durable owner preferences, supplier switches, VIP allergies, shift warnings, and reminders into `./data/memory.rl`. Long shift threads are compacted cleanly with AI SDK `pruneMessages`, `splitMessages`, and `createSummaryMessage`.
- **Hands-Free Proactive Spoken Reminders (Zero Click Required)**:
  When a timed `:Reminder` in `./data/memory.rl` reaches its `dueAt` timestamp (*"Remind me in 15 seconds to check the oven"* or *"Remind me at 9:00 PM to swap the espresso gasket"*), Maya's core watcher claims the due reminder atomically in Relate, animates the floating Voice Orb into its speaking pose, plays a soft attention chime, and **speaks out loud automatically without the manager clicking the orb**:
  > *"Hey, not to scare you, but you said I should remind you about something: Swap group-head #2 silicone gasket after closing flush tonight."*

---

## How it uses Relate

- **Mode**: **single file** (`./data/memory.rl`)
- **Why this mode**:
  - Maya is a 100% local-first Electron desktop application where one dedicated `core` `utilityProcess` ([desktop/src/core/memory/relateClient.ts](desktop/src/core/memory/relateClient.ts)) owns all graph reads and writes through a serialized single-writer async queue, `conn.setStatementTimeout(5_000)` (ADR-0692), typed `RelateError.retryable` conflict handling (ADR-0745), and explicit `begin()` / `commit()` + `db.checkpoint()` durability.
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
  - `:Episode` (`id` unique) — every voice turn, chat turn, or tool call where Maya learned a fact, note, or reminder (`(:Fact)-[:FROM]->(:Episode)-[:MENTIONS]->(:Entity)`)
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
- *(Optional, for CLI inspection)* **Relate CLI v1.6.0+**:
  - macOS / Linux: `curl -sSfL https://relatedb.ai/install.sh | bash`
  - Windows (PowerShell): `irm https://relatedb.ai/install.ps1 | iex`
- *(Optional)* Local **Ollama** (`127.0.0.1:11434`), **DeepSeek** / **OpenAI** key (for cloud AI SDK streaming), or **Zoom AI Services** `ZOOM_API_KEY` (for live bidirectional 16 kHz PCM voice). **Maya boots, speaks proactive reminders out loud, and runs every POS, chart, inventory, and Relate Cypher memory tool 100% offline out of the box with zero API keys.**

### Install & Launch

```bash
# 1. Install workspace dependencies (includes embedded @relate/relate engine)
npm install

# 2. Verify or initialize the persistent Relate single-file store (./data/memory.rl)
npm run seed

# 3. Launch the Maya Electron desktop app
npm run dev
```

### Try Connected Memory & Hands-Free Spoken Reminders Inside Maya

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

# 3. Bi-temporal as-of audit: what was true on Dec 8 vs what Maya believed on Dec 8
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
npm run lint
npm run typecheck
npm test
npm run build
```

---

## Where the data lives

- **Persistent Relate single-file store**: [`./data/memory.rl`](data/memory.rl) (committed in this repository so judges can inspect it immediately after cloning).
- **Official-standard Relate Cypher client & 16-dim semantic vector encoder**: [`desktop/src/core/memory/relateClient.ts`](desktop/src/core/memory/relateClient.ts), [`desktop/src/core/memory/semanticVector.ts`](desktop/src/core/memory/semanticVector.ts)
- **Deterministic relative-time normalizer & proactive due-reminder watcher**: [`desktop/src/core/shared/time.ts`](desktop/src/core/shared/time.ts), [`desktop/src/core/index.ts`](desktop/src/core/index.ts), [`desktop/src/renderer/src/features/agent/hooks/useProactiveReminders.ts`](desktop/src/renderer/src/features/agent/hooks/useProactiveReminders.ts)
- **Vercel AI SDK 7 `ToolLoopAgent` & Memory Manager**: [`desktop/src/core/ai/personalAgent.ts`](desktop/src/core/ai/personalAgent.ts), [`desktop/src/core/ai/memoryManager.ts`](desktop/src/core/ai/memoryManager.ts)
- **AI SDK & Live Voice Relate memory tools**: [`desktop/src/core/ai/tools.ts`](desktop/src/core/ai/tools.ts), [`desktop/src/renderer/src/features/agent/voiceMemoryTools.ts`](desktop/src/renderer/src/features/agent/voiceMemoryTools.ts)
