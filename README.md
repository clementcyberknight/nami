# Maya — Connected Voice POS & Shift Co-Pilot for Retails

Hands-free voice & AI chat POS desktop application for small restaurants that pairs exact integer-cent checkout, inventory restock ledgers, and 80mm thermal receipts with an embedded **Relate by Neo4j** (`./data/memory.rl`) knowledge graph so Maya remembers critical context about the owner, business rules, suppliers, shift handoffs, and regular guest allergies across shifts.

---

## Use case

Running a busy independent restaurant generates two completely different kinds of operational state:

1. **Hard transactional numbers** — POS orders, split payments (`Cash`, `Transfer`, `Card`, `Store Credit`), basis-point sales tax, stock deductions, restocks, and refunds.
2. **Connected institutional memory** — _Why did we switch beef suppliers last Tuesday? Which vendor delivery was shorted by one case and triggered tomorrow morning's credit reminder? What severe allergy or booth preference does Sarah Jenkins have before we ring up her Grilled Chicken Bowl? How does the owner prefer end-of-shift briefings structured?_

In most small restaurants, that second layer lives on sticky notes and disappears every shift change. **Maya** embeds **Relate by Neo4j** (`@relate/relate`) directly inside an Electron `utilityProcess` so **both the Live Voice Co-Pilot and the Personal AI Chatbot** read and write one persistent, local graph (`./data/memory.rl`) with zero external database servers or cloud lock-in:

- **Superseding Business & Owner Facts (`(:Fact)-[:SUPERSEDES]->(:Fact)`)**: When the owner updates a policy or supplier (_"Remember we switched primary protein deliveries to Hudson Valley Farms on Tue & Fri before 8 AM"_), Maya closes the prior open fact in that semantic slot and links the new fact via `[:SUPERSEDES]`, preserving full historical provenance instead of overwriting blindly.
- **Causal Shift Handoffs (`(:Staff)-[:LOGGED]->(:Note)-[:TRIGGERS]->(:Reminder)`)**: Vendor shortages and equipment warnings connect the staff member who logged them, the `:Supplier` or `:Topic` affected, and the follow-up `:Reminder` they triggered.
- **Context-First POS Ordering (`(:Guest)-[:ABOUT]->(:Topic {name: 'VIP'})`)**: Ringing up an order mentioning a regular guest automatically traverses `:Guest` memory to surface severe allergies, seating/drink preferences, and pending service-recovery comps before payment is taken.
- **Vercel AI SDK 7 `ToolLoopAgent` + Automatic Voice & Chat Memory Manager**:
  - The Personal AI Chatbot runs inside Electron's `core` `utilityProcess` via AI SDK 7's **`ToolLoopAgent`**, compacting long shift conversations along atomic tool-exchange boundaries with `pruneMessages`, `splitMessages`, `extractSummary`, and `createSummaryMessage`, and refreshing live Relate instructions between loop steps via `prepareStep`.
  - After **every** Chatbot turn and **every** Live Voice turn, Maya's AI SDK Memory Manager ([`desktop/src/core/ai/memoryManager.ts`](desktop/src/core/ai/memoryManager.ts)) uses `generateText` + `Output.object` (with a zero-latency deterministic offline extractor fallback) to automatically persist newly mentioned owner preferences, business rules (`[:SUPERSEDES]`), VIP guest allergies, supplier updates, shift notes, and reminders into `./data/memory.rl`.

---

## How it uses Relate

- **Mode**: **single file** (`./data/memory.rl`)
- **Why this mode**:
  - Maya is a local-first Electron desktop application where a single dedicated `core` `utilityProcess` ([desktop/src/core/memory/relateClient.ts](desktop/src/core/memory/relateClient.ts)) owns all graph reads and writes through a serialized single-writer async queue and explicit `begin()` / `commit()` + `db.checkpoint()` transactions.
  - Storing the entire restaurant memory graph in a single portable `.rl` file makes backups, first-launch seeding, and judge inspection trivial (`./data/memory.rl` is committed directly in the repository) with zero background daemon or Docker setup.
- **What the graph models**:

```mermaid
flowchart LR
  Owner["(:Staff {role: 'Owner'})"] -->|":OWNS"| Biz["(:Business {key: 'primary'})"]
  Staff["(:Staff)"] -->|":LOGGED"| FactNew["(:Fact {slot, closedAt: null})"]
  FactNew -->|":SUPERSEDES"| FactOld["(:Fact {slot, closedAt})"]
  FactNew -->|":ABOUT"| Topic["(:Topic)"]
  FactNew -->|":MENTIONS"| Supplier["(:Supplier)"]
  Staff -->|":LOGGED"| Note["(:Note {severity, shiftLabel})"]
  Note -->|":ABOUT"| Topic
  Note -->|":MENTIONS"| Supplier
  Note -->|":TRIGGERS"| Reminder["(:Reminder {status: 'open', dueText})"]
  Reminder -->|":ASSIGNED_TO"| Owner
  Reminder -->|":ABOUT"| Topic
  Guest["(:Guest {allergies, preferences, vipTier})"] -->|":ABOUT"| VIP["(:Topic {name: 'VIP'})"]
```

### Graph Schema, Constraints & Full-Text Indexes

- **Node Labels & Uniqueness Constraints**:
  - `:Business` (`key` unique) — restaurant name, revenue band, team size
  - `:Staff` (`key` unique) — owner/operator, head chef, floor leads
  - `:Topic` (`name` unique) — `BusinessProfile`, `OwnerPreferences`, `Suppliers`, `Kitchen`, `FrontOfHouse`, `Inventory`, `VIP`, `Compliance`
  - `:Supplier` (`key` unique) — vendor category, delivery schedule, contact, cold-chain notes
  - `:Guest` (`key` unique) — allergies, drink/seating preferences, VIP tier, service recovery context
  - `:Fact` (`id` unique, range index on `slot`) — slot-versioned business & owner facts (`recordedAt`, `closedAt`)
  - `:Note` (`id` unique) — timestamped shift handoffs, vendor complaints, equipment alerts
  - `:Reminder` (`id` unique) — open/completed follow-up actions with priority & due phrase
- **Full-Text Search Indexes (`SEARCH ... IN (FULLTEXT INDEX ... FOR $q LIMIT $k) SCORE AS score`)**:
  - `fact_ft` on `:Fact(text, slot)`
  - `note_ft` on `:Note(text, shiftLabel)`
  - `guest_ft` on `:Guest(name, allergies, preferences, recoveryContext)`

---

## Setup and run

### Prerequisites

- **Node.js 20+** and `npm`
- _(Optional, for CLI inspection)_ **Relate CLI v1.6.0+**:
  - macOS / Linux: `curl -sSfL https://relatedb.ai/install.sh | bash`
  - Windows (PowerShell): `irm https://relatedb.ai/install.ps1 | iex`
- _(Optional)_ Local **Ollama** (`127.0.0.1:11434`), **DeepSeek** / **OpenAI** key (for cloud AI SDK streaming), or **Zoom AI Services** `ZOOM_API_KEY` (for live bidirectional 16 kHz PCM voice). **Maya boots and runs every POS, chart, inventory, and Relate Cypher memory tool 100% offline out of the box with zero API keys.**

### Install & Launch

```bash
# 1. Install workspace dependencies (includes embedded @relate/relate engine)
npm install

# 2. Verify or initialize the persistent Relate single-file store (./data/memory.rl)
npm run seed

# 3. Launch the Maya Electron desktop app
npm run dev
```

### Try Relate Connected Context Inside Maya

Open the **Chat** tab (or click the floating **Voice Orb**) and try:

1. **Connected Shift & Business Briefing**:
   > _"Give me my connected shift briefing and what you remember about my business"_
2. **Remember & Supersede a Business Fact (`[:SUPERSEDES]`)**:
   > _"Remember that our primary chicken and beef supplier switched to Ridgecrest Farms on Mondays and Thursdays at 7 AM"_
3. **Context-First Guest Allergy Recall During POS Ordering**:
   > _"Sell 1 Grilled Chicken Bowl for Sarah Jenkins on card"_
4. **Log a Shift Handoff Note or Reminder**:
   > _"Log shift note: Walk-in cooler #1 condenser reading 42F after lunch rush"_
   > _"Remind me tomorrow at 8 AM to check the walk-in cooler gasket"_

### Inspect `./data/memory.rl` Directly with the Relate CLI

_(Run these while the Electron app is closed, since single-file `.rl` stores enforce single-process access; `--read-only` guarantees zero mutations during inspection.)_

```bash
# Store metadata & format check
relate info --database ./data/memory.rl

# Count nodes by label
relate query --database ./data/memory.rl --read-only \
  "MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS count ORDER BY count DESC LIMIT 20"

# Inspect superseding business facts and what they replaced ([:SUPERSEDES] provenance)
relate query --database ./data/memory.rl --read-only \
  "MATCH (cur:Fact) WHERE cur.closedAt IS NULL OPTIONAL MATCH (cur)-[:SUPERSEDES]->(old:Fact) OPTIONAL MATCH (cur)-[:ABOUT]->(t:Topic) RETURN cur.slot AS slot, t.name AS topic, cur.text AS currentFact, old.text AS supersededFact LIMIT 15"

# Traverse causal shift notes -> [:TRIGGERS] -> open reminders
relate query --database ./data/memory.rl --read-only \
  "MATCH (s:Staff)-[:LOGGED]->(n:Note)-[:TRIGGERS]->(r:Reminder {status: 'open'})-[:ABOUT]->(t:Topic) RETURN s.name AS staff, t.name AS topic, n.text AS shiftNote, r.text AS triggeredReminder, r.dueText AS due LIMIT 10"

# Inspect VIP & allergy guest memory
relate query --database ./data/memory.rl --read-only \
  "MATCH (g:Guest) RETURN g.name AS guest, g.vipTier AS tier, g.allergies AS allergies, g.preferences AS preferences LIMIT 10"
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
- **Single-writer Relate Cypher client**: [`desktop/src/core/memory/relateClient.ts`](desktop/src/core/memory/relateClient.ts)
- **Vercel AI SDK 7 `ToolLoopAgent` & Memory Manager**: [`desktop/src/core/ai/personalAgent.ts`](desktop/src/core/ai/personalAgent.ts), [`desktop/src/core/ai/memoryManager.ts`](desktop/src/core/ai/memoryManager.ts)
- **Vercel AI SDK Relate memory tools**: [`desktop/src/core/ai/tools.ts`](desktop/src/core/ai/tools.ts)
- **Live Voice Agent Relate memory tools & turn ingestion**: [`desktop/src/renderer/src/features/agent/voiceMemoryTools.ts`](desktop/src/renderer/src/features/agent/voiceMemoryTools.ts), [`desktop/src/renderer/src/features/agent/hooks/useLiveVoiceSession.ts`](desktop/src/renderer/src/features/agent/hooks/useLiveVoiceSession.ts)
