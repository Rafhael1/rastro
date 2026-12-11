# Plan: Rastro as a professional work assistant

This plan covers the five areas proposed for the next stage of Rastro. It is written against the current code (`app.js`, `intelligence.js`, `src-tauri/src/diary.rs`, migrations 001–003) and against the invariants in `AGENTS.md`.

**Status:** Phases 1, 2 and 3 are implemented (see the notes in each section). Phases 4–6 are not started.

## Order and dependencies

| Phase | Delivery | Depends on | Size |
| --- | --- | --- | --- |
| 1 | Contract foundation: task history, "Aguardando" status, saved reports | — | M |
| 2 | Proactive day: morning briefing, notifications, quick capture | 1 (waiting items in the briefing) | M |
| 3 | People and decisions as first-class views | 1 | M |
| 4 | Saved outputs and periodic review (brag doc) | 1 (reports table) | M |
| 5 | Pattern analysis and semantic search | 1 (history) | L |
| 6 | Integrations: calendar, Git, export | 2 (briefing shows meetings) | L |

Each phase is one PR, verified with the steps in its section plus the checks in `AGENTS.md`. Phase 1 is the only one that has to come first. Phases 2–4 can be done in any order after it.

### A trap that affects every phase

`Task` in `diary.rs` lists its fields explicitly and does not use `#[serde(flatten)]`. A field that the frontend adds to a task (`history`, `waitingOn`, …) **is silently dropped on save in the desktop app** unless it is also added to the Rust struct. The web POC keeps it, so this only shows up in Tauri. Every contract change below updates three places together: `src/desktop.ts` (types), `diary.rs` (struct + test) and this document.

---

## Phase 1: contract foundation

> Implemented. Differences from the plan below: `reports.kind` is validated by a Rust enum (`week`, `draft`) without an SQL `CHECK`, so phase 4 adds `review` without rebuilding the table. Report sources also store `quote` and `taskId` for navigation. The closing rule for "aguardando" was left out because `closing_items.kind` only accepts `decision`, `task` and `blocker`; it is tracked under "Limites atuais" in `PROJETO.md`.

### 1a. Task history (`history`)

**Goal:** record every transition, so phase 5 can measure time blocked, rescheduling and recurring causes.

- **Contract:** `task.history?: { on: DateKey, kind: 'status' | 'review' | 'moved', from?: string, to?: string }[]`. It is stored in the task's existing JSON (`tasks.data`), so **no SQL migration**. Add `history: Option<Vec<TaskEvent>>` to `Task` in Rust with `kind` as an enum.
- **Single write point:** `setTaskStatus` (`app.js:51`) already handles every status change, so append there. Rescheduling and "trazer para este dia" set fields directly (`app.js:632`, `679`, `689`, `697`; `intelligence.js:623`). Move those into one helper, `scheduleReview(task, date, onDate)`, that writes `reviewOn`, increments `deferrals` where it applies, and appends the event. Write the `moved` event on the original task when it is brought to another day.
- **Existing data:** no backfill. Analyses based on history say "desde DD/MM" (since that date), using the first recorded event. Fields that already exist (`blockedOn`, `completedOn`, …) remain the source of truth for the current state.
- **Cap:** keep the last 50 events per task, so that tasks postponed for months stay small.
- **Test:** Rust round-trip with `history`. In the web POC, block → unblock → reschedule → bring to today, reload, and check the four events.

### 1b. "Aguardando" status (waiting on someone)

**Goal:** separate "I'm waiting on Ana" (normal, needs a follow-up) from "I'm blocked" (a problem).

- **Contract:** new status `waiting` in `TaskStatus` (Rust), in the type in `desktop.ts` and in `statusOptions`. `person` is required when the status is `waiting` (validated in the form, so it fails early). It reuses `reviewOn` as the date to chase up.
- **Behavior:** `isPending` includes `waiting`. `pendingReview` shows it on the chase-up date with the question "<pessoa> já respondeu?" ("Has <person> replied?"). In the closing, the local rules (`classifyNote`) recognize "aguardando/esperando <nome>" ("waiting for <name>").
- **AI:** the `resolve` mode (in `intelligence-modes.json` and `server.mjs`) accepts `waiting` as a current status and can propose `done` or `open` when the person has replied.
- **Styles:** a new status badge using the existing tokens in `styles.css`.

### 1c. Saved reports (`reports`)

**Goal:** stop losing weekly summaries and drafts when the session ends.

- **SQLite:** migration `005_reports.sql`:
  ```sql
  CREATE TABLE reports (
      id TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('week', 'draft', 'review')),
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      created_on TEXT NOT NULL,
      data TEXT NOT NULL CHECK (json_valid(data))
  ) STRICT;
  ```
  Bump the `user_version` limit in `Database::initialize` to 4.
- **Commands:** `load_reports`, `save_report` and `delete_report` in a new `reports.rs` module, keeping reports outside the per-day diary write (they are not day data). In the web POC: the `rastro.relatorios.v1` key in `localStorage`, behind the same interface in `browser-runtime.js` / `desktop.ts`.
- **Content in `data`:** `{ audience?, items: [{ text, sources: [{ date, text }] }], finalText }`. **Sources are saved as a snapshot** (date + quote), not as `R1` IDs, which are only valid within one request. A link opens the day and highlights the quote if it still exists, using the behavior the chat already has.
- **Test:** Rust migration from version 3 to 4 on a database that has days, and a report save/read round-trip.

---

## Phase 2: proactive day

> Implemented. Differences from the plan below: "Sugerir foco do dia" is a button in both environments, with no automatic run on the web. Notifications start at 08:00 and are skipped while the window has focus. Close-to-tray is a Settings option, off by default; with it off, closing saves and quits the app. The shortcut is fixed at `CommandOrControl+Shift+Space` (`⌥⌘Space` is the Finder search on macOS) and is registered in Rust. Settings reports when another app holds it. The capture window is a separate page (`capture.html`) instead of a `?view=capture` route, so it does not load the whole diary.

### 2a. Morning briefing

- **Where:** a card at the top of the day view when `activeDate === today` and the day has not been closed. It can be dismissed for the day (`rastro.briefing.dispensado` = date).
- **Local content (no AI):** follow-ups due today, overdue follow-ups, chase-ups for "Aguardando" items, open blocked tasks with how many days they have been blocked, and the previous working day's decisions. Everything comes from functions that already exist (`pendingReview`, `dayPlanSources`).
- **AI:** a "Sugerir foco do dia" (Suggest today's focus) button that reuses the `plan` mode. Web: may run automatically once a day (Ollama is local). Tauri: button only (sending policy).
- **Day rollover:** `refreshToday` (`app.js:400`) already detects the date change, so it should also re-render the card.

### 2b. System notifications (Tauri)

- **Dependency:** `tauri-plugin-notification` + the `notification:default` permission in `capabilities/`.
- **Rule:** on startup and on every day change (`refreshToday`), if there are follow-ups due today and none has been notified on that date, send **one** grouped notification ("3 retomadas para hoje", "3 follow-ups for today"). The date of the last notification goes in `localStorage`. Do not notify for each item, and do not put note text in the notification body (privacy on the lock screen).
- **Limit:** this only works with the app open (including minimized). To get notifications with the window closed, combine it with 2c (a tray keeps the process alive). Document that.
- **Web:** stays as it is (badge with a count). It is not worth having two paths.

### 2c. Quick capture and tray

- **Dependencies:** Tauri's `tray-icon` feature and `tauri-plugin-global-shortcut`.
- **Tray:** closing the window hides it instead of quitting (adjust the `onCloseRequested` in `desktop.ts`, which currently saves and destroys the window: keep the save and switch `destroy` to `hide`). The menu has "Abrir Rastro" (Open Rastro), "Captura rápida" (Quick capture) and "Sair" (Quit), and Quit runs the save flush.
- **Shortcut:** configurable, default `⌥⌘Space`. It opens a small `capture` window (a second entry in `tauri.conf.json`, same frontend, `?view=capture` route) with one field. Enter sends the text to the `record` mode (it is an explicit action, so the policy holds) and shows the proposal for confirmation in the same window, so the "confirm before applying" invariant still holds. Esc closes.
- **Persistence:** the capture window has its own `days` copy, so it does not write the diary itself. It sends the confirmed proposal to the main window with `emit`, and the main window applies it and saves. This keeps a single writer.
- **Settings:** a "Captura rápida" section in `src/settings.ts` for the shortcut.

---

## Phase 3: people and decisions

> Implemented. Differences from the plan below: people and decisions share one view, **Pessoas e decisões**. The person field is shown for every task and is required only for `waiting`. Decisions due for revisit appear in that view and in **Seu dia**, not in the task follow-up queue, which only handles tasks. The migration is `006_decisions.sql`, because `005` holds the reports. **Preparar 1:1** uses the week shown in Inteligência and only records that mention the person (whole word, accents ignored); with none, it says so and makes no AI call.

### 3a. People view

- **Derived, no new storage:** group tasks by normalized `person` (reuse `classificationKey`, `app.js:181`). For each person: **Eu devo** (open/blocked tasks with that person: things I owe them), **Aguardando** (`waiting` status: what they owe me), **Concluídas recentemente** (recently completed, last 30 days) and decisions whose text mentions the name.
- **Navigation:** a new view next to **Projetos e assuntos**, with the same filter and source-link components.
- **1:1 prep:** a "Preparar 1:1" (Prepare 1:1) button on each person's page calls `draft` with `audience: '1:1'` and sources filtered to that person. The result can be saved as a report (1c).
- **Name autocomplete:** the `person` field gets a datalist built from people already registered, the same way subjects work (`renderSubjectSuggestions`).

### 3b. Decision log

- **Contract:** `closing_items` gains optional `revisit_on` and `context` (migration `005_decisions.sql`, `ALTER TABLE ... ADD COLUMN`). `ClosingItem` in Rust and the type in `desktop.ts` gain `revisitOn?` and `context?`.
- **Capture:** in **Fechar o dia** (Close the day), decisions get optional "Por quê" (why) and "Revisar em" (revisit on) fields.
- **View:** **Decisões** (Decisions) lists every decision by date with a text filter and links to the day. Decisions whose `revisitOn` has arrived enter `pendingReview` as a follow-up of the "decisão" type with the actions "Mantida" (kept), which clears `revisitOn`, and "Revisar" (revise), which creates a task.
- **AI:** `ask` already receives decisions as sources, so nothing changes there.

---

## Phase 4: saved outputs and periodic review

- **Save:** "Salvar" (Save) buttons on the weekly summary and on the final draft text write to `reports` (1c). The week view shows "Resumo salvo em DD/MM" (Summary saved on DD/MM) and opens it without calling the AI again.
- **Reports view:** a list by period and type, opening, editing `finalText`, copying, deleting with confirmation.
- **Periodic review (brag doc):** a new `review` mode in `intelligence-modes.json` + `server.mjs`.
  - **Input:** the summaries saved in the period (month, quarter, custom range) plus completed tasks and decisions in the period, each with an ID. When a week in the period has no saved summary, the UI says so and offers to generate it first, instead of sending everything raw (which would exceed the 50 kB limit in `intelligence.rs`).
  - **Output:** sections `entregas` (deliveries), `impacto` (impact), `decisões` (decisions), `aprendizados` (learnings), `próximos passos` (next steps), up to 5 items each, with mandatory source IDs, validated like `week`.
  - **Instruction:** do not invent metrics or impact that the records do not state. With insufficient context, return empty sections and let the UI say so.
- **Export:** "Copiar como Markdown" (Copy as Markdown) on any report. Saving to a file is covered in 6c.

---

## Phase 5: analysis and semantic search

### 5a. Patterns (Central / Inteligência)

Computed locally from `history` (1a), without AI:

- Average and maximum time blocked per project and per person.
- Most-postponed tasks (`deferrals`, plus `review` events).
- Recurring blocker reasons: group `blockerReason` with the `terms()` function in `diary-search.js` and show the top 5.
- Throughput per week (completed vs created).

Show it as a new section in the Central, with an empty state ("Dados registrados desde DD/MM", data recorded since DD/MM). Optionally, a "Interpretar padrões" (Interpret patterns) button with a small `patterns` mode that receives **only the aggregates**, not the notes.

### 5b. Hybrid semantic search

- **Engine per environment:** web uses Ollama embeddings (`nomic-embed-text`) via a new `/api/embeddings` route in `server.mjs`. Tauri uses OpenAI `text-embedding-3-small` via a Rust command.
- **Privacy (Tauri):** indexing sends the **whole diary** to OpenAI. So it starts with an explicit "Indexar diário" (Index the diary) action in Settings that shows what will be sent, and only new or changed excerpts are re-indexed after that, also behind a button or a per-question opt-in. This is the decision in the plan that needs your approval most (see below).
- **Storage:** table `embeddings(source_hash TEXT PRIMARY KEY, model TEXT, vector BLOB)` (migration 006). The key is the hash of the excerpt's text, so edited excerpts invalidate themselves.
- **Ranking:** combine the current score (`buildDiarySearch`) with cosine similarity (rank fusion) and keep the 16-excerpt limit. When no index exists, the current search alone is the defined path, not a fallback.

---

## Phase 6: integrations (read only, on demand)

### 6a. Calendar (ICS)

- **Source:** an ICS feed URL (Google, Outlook and iCloud all provide one) configured in Settings and stored in SQLite like the OpenAI key. It is fetched by Rust (`reqwest` is already a dependency), with an ICS parser (`icalendar` crate).
- **Use:** the briefing (2a) lists today's meetings. "Criar anotação da reunião" (Create meeting note) inserts a template into the day's notes (`## 10:00 · Nome da reunião`, then **Participantes**, **Decisões** and **Ações** for participants, decisions and actions), which the closing and `resolve` already know how to read.
- **AI:** event titles go into the sources only when the user runs an AI action, per the existing policy.
- **Web:** keep it out of scope (CORS + no backend for credentials). Say so in the docs.

### 6b. Local Git

- **Source:** a list of repository folders and the author email (default `git config user.email`), in Settings.
- **Rust command:** `git_activity(date)` runs `git log --since --until --author --format` in each repository, with a timeout and without a shell. Nothing goes to the network.
- **Use:** an "Atividade" (Activity) block in the day and in the closing. Commits can become a note ("Inserir resumo dos commits", insert a commit summary) and count as sources in `week`/`review`.
- **Jira/Linear:** left for after this, because they need tokens and a per-service API. Same pattern: token in the app's data folder, a Rust command, read only.

### 6c. File export

- **Dependency:** `tauri-plugin-dialog` for "Salvar como…" (Save as…). Rust writes the file.
- **Formats:** Markdown for the diary (period) and for reports. The diary JSON already exists for importing.
- **Web:** a Blob download.

---

## Decisions that need your call

1. **Embeddings on OpenAI (5b):** acceptable to send the whole diary once to build the index, with explicit consent? If not, semantic search is web/Ollama only and the desktop keeps keyword search.
2. **Close-to-tray (2c):** changes the expected behavior of the close button. Okay, or should it be an option in Settings, off by default?
3. **"Aguardando" as a new status (1b):** it changes the persisted enum (Rust, TS, AI schemas). The lighter alternative is a `waitingOn` field on `open` tasks. I recommend the status, because it keeps the transitions explicit.
4. **Integrations:** confirm ICS + local Git first, with Jira/Linear later.
5. **Language of this file:** it is in English because of our conversation. The rest of `docs/` is in Portuguese, so translate it before committing?

## Verification per phase

- Always: `npm run check`, `npm run build:web`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`.
- Web POC (`node server.mjs`): the phase's flow with save + reload, day rollover, history navigation, and a case with insufficient context for any new AI mode.
- Persistence: open a database from the previous version and check that the migration preserves days, tasks and closings.
- Update `docs/PROJETO.md` (feature table, contract, AI modes, environments) in each phase's PR.
