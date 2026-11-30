# Feature Ideas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Testers send a private idea from a "Suggest an idea" entry under "Report a bug" (mobile You tab, web Settings → Help). The idea lands in the same Admin inbox, labelled Idea, with an "Idea from …" alert email.

**Architecture:** The existing `reports` pipeline gets a `kind` field (`bug` | `idea`). The kind is set by the entry point, sent as one more multipart field, stored in a new `bug_reports.kind` column (added by a migration on existing databases), and shown as a label in the inbox. Each client gets a kind-keyed copy table, so one form serves both kinds.

**Tech Stack:** Fastify 5 + `@fastify/multipart`, `node:sqlite`, zod; React + Tailwind (web); Expo Router (mobile); `node:test` everywhere.

**Spec:** `docs/superpowers/specs/2026-11-30-feature-ideas-design.md`

## Global Constraints

- **Kinds.**
  - `kind` is exactly `"bug" | "idea"`.
  - Column: `kind TEXT NOT NULL DEFAULT 'bug' CHECK (kind IN ('bug','idea'))`.
  - A missing `kind` field means `bug`.
  - Any other value is a 400 `{ error: t(locale, "reports.invalidKind"), field: "kind" }`.
- **Names stay put.**
  - These names do not change: table `bug_reports`, types `BugReport`/`ReportRow`, the `/reports` routes, the `reports` module, the `/admin/reports` path, and the log line `"bug report alert failed"`.
  - Nothing new is added: no module, table, bucket, route or Railway variable.
- **Multipart limits:** `files: 1, fields: 7, parts: 8`. `fileSize` and `fieldSize` are unchanged.
- **Rate limit:** unchanged, 10 per user per hour on `POST /reports`, shared by both kinds.
- **Copy:**
  - User-facing strings come in en and pt-PT, exactly as the spec's Copy section gives them.
  - The Admin page, its row labels and the alert subject are English literals.
- **Mobile:** no native dependency, and no change to `mobile/package.json` or `mobile/app.json`. It ships by OTA.
- **Repo rules:**
  - API changes are additive (`backend/AGENTS.md`).
  - No code comments (root `AGENTS.md`).
- **Every task leaves every package green.**
  - A change under `packages/` makes `scripts/gate.mjs` run the web and mobile checks too.
  - So Task 1, which makes `ReportFields.kind` required, also passes `"bug"` at the two existing submit sites.
  - Each task ends with `node scripts/gate.mjs --plan docs/superpowers/plans/2026-11-30-feature-ideas.md --task N`, run on its uncommitted changes. It runs every Verify command those changes need and fails on any file outside the task's Files list.

## Review Focus

1. **An old client.** An Android tester runs a JS bundle from before this change and sends a report with no `kind`. It is saved as a bug with a 201. Covered by the Task 1 test `a report without a kind is a bug and an idea keeps its kind`.
2. **The largest legitimate request.** An idea with all 7 fields and a screenshot (8 parts) gets a 201, not a 413. Covered by the Task 1 test `an idea with every field and a screenshot is saved`.
3. **A database from before kinds.** This means a dev `reports.sqlite` today, or production's once #465 is deployed.
   - It opens without error, its old rows read as bugs, and new ideas insert.
   - Opening it again is a no-op.
   - Covered by the Task 1 test `a bug_reports table from before kinds gains the column and its rows read as bugs`.
4. **Separate web drafts.** On the web, a tester types a bug report, closes the sheet and opens "Suggest an idea".
   - The idea sheet is empty.
   - Reopening "Report a bug" still shows the bug draft.
   - The web has no interaction test harness, so the Task 5 browser pass checks this.
5. **One shared rate limit.** Ten sends mixing bugs and ideas, then an eleventh of either kind, gives a 429. Covered by the Task 1 rate-limit test.

---

### Task 1: Shared kind and backend storage, validation and alert

**Files:**
- Modify: `packages/shared/src/reports/types.ts`
- Modify: `packages/shared/src/reports/format.ts`
- Test: `packages/shared/src/reports/format.test.ts`
- Modify: `backend/src/modules/reports/adapters/sqlite/schema.sql`
- Modify: `backend/src/modules/reports/adapters/sqlite/connection.ts`
- Modify: `backend/src/modules/reports/adapters/sqlite/sqliteReportsRepository.ts`
- Modify: `backend/src/modules/reports/domain/ports.ts`
- Modify: `backend/src/modules/reports/routes.ts`
- Modify: `backend/src/modules/reports/plugin.ts`
- Modify: `backend/src/modules/reports/alert.ts`
- Modify: `backend/src/i18n/messages/en.ts`
- Modify: `backend/src/i18n/messages/pt-PT.ts`
- Modify: `backend/README.md`
- Modify: `docs/services.md`
- Modify: `frontend/src/api/reports.ts`
- Modify: `frontend/src/components/ReportBugSection.tsx`
- Modify: `mobile/src/app/report-bug.tsx`
- Test: `backend/src/modules/reports/service.test.ts`
- Test: `backend/src/modules/reports/plugin.test.ts`
- Test: `frontend/scripts/test-report-bug.mts`

**Interfaces:**
- Produces, re-exported from `@scripta/shared` through the existing `reports/index.ts`:
  - `type ReportKind = "bug" | "idea"`
  - `const REPORT_KINDS: readonly ReportKind[] = ["bug", "idea"]`
  - `interface ReportFields extends ReportBuild { kind: ReportKind; message: string }`. `BugReport` gains `kind` through it. `ReportBuild` is unchanged.
  - `reportFieldEntries` emits `["kind", fields.kind]` right after `["message", …]`.
- Produces in the backend:
  - `ReportRow` gains `kind: ReportKind`.
  - `applyReportsMigrations(db: DatabaseSync): void` is exported from `connection.ts`. `openReportsDb()` calls it.
  - `GET /reports` rows carry `kind`.
  - The alert subject is `Idea from {sender}` for ideas and `Bug report from {sender}` for bugs.
- Produces for the clients:
  - `webReportFields(kind: ReportKind, message: string, userAgent: string): ReportFields`. This is its final signature. `ReportBugSection` calls it with `"bug"` until Task 2.
  - Mobile `report-bug.tsx` sends `reportFieldEntries({ ...build, kind: "bug", message: message.trim() })` until Task 4 replaces the screen.

- [ ] **Step 1: Write the failing shared test.** In `format.test.ts`, the `reportFieldEntries skips null fields` input gains `kind: "idea"`, and its expected array becomes `[["message", "m"], ["kind", "idea"], ["platform", "ios"], ["os", "iOS 18"]]`.

- [ ] **Step 2: Write the failing backend tests.**
  - In `service.test.ts`:
    - Load `applyReportsMigrations` with `await import("./adapters/sqlite/connection.js")` after the env preamble, like the file's other imports. `connection.ts` imports `config/env.js`, which exits the process on an unset env, and a static import is hoisted above the preamble.
    - `setup()` builds its database with `applyReportsMigrations(db)` instead of `db.exec(schema)`.
    - `fields` gains `kind: "bug" as const`.
    - New test `an idea is stored with its kind`:
      - submit `{ ...fields, kind: "idea", screenshot: null }`
      - the returned report's `kind` is `"idea"`, and `service.list()[0].kind` is `"idea"`
    - New test `a bug_reports table from before kinds gains the column and its rows read as bugs`:
      - Create the table with the pre-change DDL, copied from `git show b0e27702:backend/src/modules/reports/adapters/sqlite/schema.sql` into a test constant.
      - Insert one row with raw SQL.
      - Call `applyReportsMigrations(db)` twice; neither call throws.
      - `createSqliteReportsRepository(db).list()[0].kind` is `"bug"`.
      - Inserting a row with `kind: "idea"` through the repository succeeds.
      - A raw `INSERT` with `kind = 'other'` throws, because of the CHECK.
  - In `plugin.test.ts`:
    - `base` stays without `kind`, so every existing test keeps exercising the old-client path.
    - New test `a report without a kind is a bug and an idea keeps its kind`:
      - one send with `fieldParts()` and one with `fieldParts({ kind: "idea" })`, both 201
      - in the admin list, the row with the first 201's `id` has kind `"bug"`, and the row with the second's has `"idea"`
      - Look rows up by `id`, not by position: two sends in the same millisecond tie on `created_at`, and the tie-break is a random UUID.
    - New test `an unknown kind is 400 with its field`:
      - `kind: "feature"` and `kind: ""` each give a 400 with `field` `"kind"`
      - the en error is `"Unknown report type."`
      - with `accept-language: pt-PT`, the error is `"Tipo de comunicação desconhecido."`
    - New test `an idea with every field and a screenshot is saved`: `[...fieldParts({ kind: "idea" }), { name: "screenshot", file: await png(), type: "image/png" }]` gives a 201.
    - Changed test `a validation error answers in Portuguese…`: it now expects `"Escreva uma mensagem com no máximo 4000 caracteres."`
    - Changed test `the 11th report in an hour…`:
      - the ten sends alternate `kind` `"bug"` and `"idea"`
      - the 11th send, with `kind: "idea"`, gives a 429
    - Changed test `the alert gets the report after it is saved`:
      - a third send `fieldParts({ kind: "idea" })` from `tester`
      - `calls[2].subject` is `"Idea from @tester"`
      - the first two subjects are unchanged
    - Changed test `too many fields or an oversized field…`: the extra-field case sends `[...fieldParts({ kind: "bug" }), { name: "extra", value: "x" }]` (8 fields) and still expects a 413.
  - In `frontend/scripts/test-report-bug.mts`:
    - `webReportFields describes the browser…` calls `webReportFields("idea", "It broke", "Mozilla/5.0 X")` and expects `kind: "idea"` in the deep-equal object.
    - The multipart test calls `webReportFields("bug", "Hello", "UA")` and asserts `body.get("kind") === "bug"`.

- [ ] **Step 3: Run the tests to see them fail.**
  - Run `npm test --workspace @scripta/shared`. Expected: FAIL on `reportFieldEntries`.
  - Run `npm test --workspace backend`. Expected: FAIL in `reports/service.test.ts` and `reports/plugin.test.ts`, on a missing `applyReportsMigrations` export and on the kind assertions.
  - Run `npm test --workspace frontend`. Expected: FAIL in `test-report-bug.mts`, on the `kind` assertions.

- [ ] **Step 4: Implement the shared change.** Add `ReportKind`, `REPORT_KINDS` and `ReportFields.kind` in `types.ts`, and the `kind` entry in `reportFieldEntries`.

- [ ] **Step 5: Implement the backend.**
  - **Schema and migration:**
    - `schema.sql` gains the `kind` column, from Global Constraints, after `message`.
    - `applyReportsMigrations` runs `schema.sql`, then reads `PRAGMA table_info(bug_reports)`.
    - If `kind` is missing, it runs `ALTER TABLE bug_reports ADD COLUMN kind TEXT NOT NULL DEFAULT 'bug' CHECK (kind IN ('bug','idea'))`.
    - Follow `applyTierlistsMigrations` in `backend/src/modules/tierlists/adapters/sqlite/connection.ts`.
  - **Repository:** the `Row` type, `toRow`, and the INSERT statement and its params carry `kind`.
  - **Routes:**
    - `submissionSchema` gains `kind: z.enum(REPORT_KINDS as [string, ...string[]], { message: "reports.invalidKind" }).default("bug")`.
    - The submit call casts `kind` the way it casts `platform`.
  - **Plugin:** the multipart limits become `fields: 7, parts: 8`.
  - **Alert:** the subject is chosen by `report.kind`.
  - **i18n:**
    - `reports.invalidMessage`: en `"Write a message of up to {max} characters."`, pt-PT `"Escreva uma mensagem com no máximo {max} caracteres."`
    - New `reports.invalidKind`: en `"Unknown report type."`, pt-PT `"Tipo de comunicação desconhecido."`
  - **Docs:**
    - `backend/README.md:909` reads "a bug report or idea screenshot".
    - The R2 row in `docs/services.md` reads "bug report and idea screenshots".
  - **Clients:**
    - `webReportFields` takes `kind` as its first parameter.
    - `ReportBugSection` passes `"bug"`.
    - Mobile `report-bug.tsx` adds `kind: "bug"` to the fields it sends.

- [ ] **Step 6: Run the gate.** Run `node scripts/gate.mjs --plan docs/superpowers/plans/2026-11-30-feature-ideas.md --task 1`. Expected: `RESULT: PASS`, covering the shared, backend, frontend and mobile checks.

- [ ] **Step 7: Commit** with the message "Reports carry a kind: bug or idea".

---

### Task 2: Web Settings — Suggest an idea, and the privacy page

**Files:**
- Delete: `frontend/src/components/ReportBugSection.tsx`
- Create: `frontend/src/components/HelpSection.tsx`
- Create: `frontend/src/lib/reportCopy.ts`
- Modify: `frontend/src/pages/SettingsPage.tsx`
- Modify: `frontend/src/pages/PrivacyPage.tsx`
- Modify: `frontend/src/i18n/messages/en/settings.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/settings.ts`
- Modify: `frontend/src/i18n/messages/en/shell.ts`
- Modify: `frontend/src/i18n/messages/pt-PT/shell.ts`
- Test: `frontend/scripts/test-report-bug.mts`

**Interfaces:**
- Consumes: `ReportKind`, `REPORT_KINDS` and `webReportFields(kind, message, userAgent)` from Task 1.
- Produces:
  - `REPORT_COPY: Record<ReportKind, { label; hint; button; intro; sent }>` in `lib/reportCopy.ts`. Each value is a settings message key.
    - `bug` maps to the existing keys `settings.reportBug`, `settings.reportBugHint`, `settings.reportBugButton`, `settings.reportBugIntro` and `settings.reportBugSent`.
    - `idea` maps to `settings.suggestIdea`, `settings.suggestIdeaHint`, `settings.suggestIdeaButton`, `settings.suggestIdeaIntro` and `settings.suggestIdeaSent`.
    - It lives outside the component file because `react/only-export-components` allows only primitive constant exports.
  - `HelpSection()` replaces `ReportBugSection()` in `SettingsPage.tsx`. Use `git mv` so history follows the file.

- [ ] **Step 1: Write the failing tests** in `test-report-bug.mts`:
  - New test `the idea copy matches the spec in both languages`:
    - It reads the `en` and `pt-PT` settings catalogs at `REPORT_COPY.idea.*`.
    - en: label `"Suggest an idea"`, hint `"Something you'd like Atmyshelf to do?"`, button `"Suggest"`, intro `"What would make Atmyshelf better for you? A sketch or screenshot helps."`, sent `"Thanks — your idea was sent."`
    - pt-PT: `"Sugerir uma ideia"`, `"Gostava que o Atmyshelf fizesse algo?"`, `"Sugerir"`, `"O que tornaria o Atmyshelf melhor para si? Um esboço ou captura de ecrã ajuda."`, `"Obrigado — a sua ideia foi enviada."`
    - `REPORT_COPY.bug.label` is `"settings.reportBug"`.
  - The settings-page test also asserts:
    - en has `>Suggest an idea<` and `>Something you&#x27;d like Atmyshelf to do\?<`. Match whatever `renderToStaticMarkup` escapes the apostrophe to.
    - `indexOf("Report a bug") < indexOf("Suggest an idea") < indexOf("Delete account")`
    - pt-PT has `>Sugerir uma ideia<`.

- [ ] **Step 2: Run the tests to see them fail.** Run `npm test --workspace frontend`. Expected: FAIL in `test-report-bug.mts`.

- [ ] **Step 3: Implement.**
  - **`HelpSection`:**
    - It renders the `settings.helpGroup` `SettingGroup` with one `SettingRow` per kind in `REPORT_KINDS` order, inside the existing `LIST_PANEL`.
    - Each kind keeps its own draft: message, screenshot, error and sending state.
    - One sheet is open at a time, and it is rendered **outside** `LIST_PANEL`, whose `divide-y` would otherwise put a border on the fixed backdrop.
    - The sheet code exists once and reads its title, intro, textarea label and toast from `REPORT_COPY[kind]`.
    - It submits `webReportFields(kind, …)`.
    - Keep the current behaviour: the screenshot preview URL is revoked, and the draft is cleared only after a successful send.
  - **i18n:** add the five `settings.suggestIdea*` keys in both catalogs, with the strings from Step 1.
  - **Privacy page:**
    - The `Bug reports` section is retitled `Bug reports and ideas`.
    - "When you send a bug report," becomes "When you send a bug report or an idea,". The rest of the paragraph is unchanged.
    - The `dateTime` attribute and `shell.privacyDate` (en `D Month YYYY`, pt-PT `D de mês de YYYY`) move to the implementation date (`date +%F`).

- [ ] **Step 4: Run the gate.** Run `node scripts/gate.mjs --plan docs/superpowers/plans/2026-11-30-feature-ideas.md --task 2`. Expected: `RESULT: PASS`.

- [ ] **Step 5: Commit** with the message "Suggest an idea from web Settings".

---

### Task 3: Admin inbox — kind labels and the Inbox tab

**Files:**
- Modify: `frontend/src/components/BugReportList.tsx`
- Modify: `frontend/src/pages/AdminReportsPage.tsx`
- Modify: `frontend/src/lib/areas.ts`
- Test: `frontend/scripts/test-admin-reports.mts`
- Test: `frontend/scripts/test-page-frame.mts`

**Interfaces:**
- Consumes: `BugReport.kind` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - In `test-admin-reports.mts`:
    - The `report()` fixture defaults to `kind: "bug"`.
    - New test `each row is labelled Bug or Idea and the mail subject follows the kind`:
      - Render `[report("b"), report("i", { kind: "idea" })]`.
      - `>Bug<` and `>Idea<` each appear exactly once.
      - The html includes `subject=Your%20Atmyshelf%20bug%20report` and `subject=Your%20Atmyshelf%20idea`.
    - The empty-state tests look for `"Nothing from testers yet."` instead of `"No bug reports yet."`.
  - In `test-page-frame.mts:318`, the expected Admin tab labels become `["Daily", "Genres", "Synopses", "Translations", "Inbox"]`.

- [ ] **Step 2: Run the tests to see them fail.** Run `npm test --workspace frontend`. Expected: FAIL in those two files.

- [ ] **Step 3: Implement.**
  - **`BugReportRow`:**
    - It shows `"Bug"` or `"Idea"` from `report.kind`, on its own line above the sender line.
    - Use classes that already exist. There is no badge class: `chipClass` is a 44px interactive control, so don't use it.
    - The mailto subject is `"Your Atmyshelf idea"` for ideas and `"Your Atmyshelf bug report"` for bugs.
  - **`AdminReportsPage`:**
    - Empty state: title `"Nothing from testers yet."`, body `"Bug reports and ideas from testers show up here."`
    - Load error: `"The inbox didn't load."`
  - **`areas.ts:60`:** the label is `"Inbox"`.

- [ ] **Step 4: Run the gate.** Run `node scripts/gate.mjs --plan docs/superpowers/plans/2026-11-30-feature-ideas.md --task 3`. Expected: `RESULT: PASS`.

- [ ] **Step 5: Commit** with the message "Label ideas in the Admin inbox and rename its tab".

---

### Task 4: Mobile — Suggest an idea in the You tab

**Files:**
- Create: `mobile/src/features/report/reportCopy.ts`
- Test: `mobile/src/features/report/reportCopy.test.ts`
- Create: `mobile/src/features/report/ReportScreen.tsx`
- Modify: `mobile/src/app/report-bug.tsx`
- Create: `mobile/src/app/suggest-idea.tsx`
- Modify: `mobile/src/features/you/YouScreen.tsx`
- Modify: `mobile/src/i18n/messages/en/shell.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/shell.ts`

**Interfaces:**
- Consumes: `ReportKind`, `REPORT_KINDS`, `reportFieldEntries` from Task 1.
- Produces:
  - `REPORT_SCREENS: Record<ReportKind, { route: "/report-bug" | "/suggest-idea"; row: MessageKey; title: MessageKey; intro: MessageKey; placeholder: MessageKey; sent: MessageKey }>` in `reportCopy.ts`. `MessageKey` comes from `mobile/src/i18n/index.ts:8`.
    - `bug` is `/report-bug` with the existing keys `shell.youReportBug`, `shell.reportBugTitle`, `shell.reportBugIntro`, `shell.reportBugPlaceholder` and `shell.reportBugSent`.
    - `idea` is `/suggest-idea` with `shell.youSuggestIdea`, `shell.suggestIdeaTitle`, `shell.suggestIdeaIntro`, `shell.suggestIdeaPlaceholder` and `shell.suggestIdeaSent`.
  - `ReportScreen({ kind }: { kind: ReportKind })` in `ReportScreen.tsx`.

- [ ] **Step 1: Write the failing test** `reportCopy.test.ts`:
  - `REPORT_SCREENS.bug.route` is `"/report-bug"`, and `REPORT_SCREENS.idea.route` is `"/suggest-idea"`.
  - The en `shell` catalog at `REPORT_SCREENS.idea.{row,title,intro,placeholder,sent}` is `"Suggest an idea"`, `"Suggest an idea"`, `"What would make Atmyshelf better for you? A sketch or screenshot helps."`, `"Your idea"` and `"Thanks — your idea was sent."`
  - pt-PT at the same keys: `"Sugerir uma ideia"`, `"Sugerir uma ideia"`, `"O que tornaria o Atmyshelf melhor para si? Um esboço ou captura de ecrã ajuda."`, `"A sua ideia"` and `"Obrigado — a sua ideia foi enviada."`
  - `REPORT_SCREENS.bug.title` is `"shell.reportBugTitle"`.
  - `each route sends its own kind`:
    - It reads `src/app/report-bug.tsx` and `src/app/suggest-idea.tsx` as text.
    - The first matches `/<ReportScreen kind="bug" \/>/`, and the second matches `/<ReportScreen kind="idea" \/>/`.
    - This is the automated coverage for "the mobile kind sent from each entry point". The Task 5 device pass checks it end to end.

- [ ] **Step 2: Run the test to see it fail.** Run `npm test --workspace mobile`. Expected: FAIL, because `reportCopy.ts` doesn't exist yet.

- [ ] **Step 3: Implement.**
  - **`ReportScreen`:**
    - Move the body of `app/report-bug.tsx`, including the module-level `build`, into `ReportScreen.tsx`.
    - It takes its copy from `REPORT_SCREENS[kind]` and sends `reportFieldEntries({ ...build, kind, message: message.trim() })`.
    - Signed out, it redirects to `/login` with `returnTo: REPORT_SCREENS[kind].route`.
  - **Routes:**
    - `app/report-bug.tsx` default-exports a component that renders `<ReportScreen kind="bug" />`.
    - `app/suggest-idea.tsx` does the same with `"idea"`.
  - **You tab:** `YouScreen` renders the Report-a-bug and Suggest-an-idea rows by mapping `REPORT_KINDS` to `REPORT_SCREENS[kind]`. Each row is the current report-bug `Pressable`, written once, showing `.row` and calling `router.push(screen.route as never)`. Sign out stays last.
    - The `as never` follows `YouScreen.tsx:56`. `typedRoutes` is on, and the git-ignored `mobile/.expo/types/router.d.ts` on a dev machine has no `/suggest-idea` until Metro regenerates it, so a typed push fails the local `tsc`.
    - Don't start Metro to regenerate it. The emulator lease belongs to whichever worktree holds it.
  - **i18n:** add the five `shell.*Idea*` keys in both catalogs, with the strings from Step 1.

- [ ] **Step 4: Run the gate.** Run `node scripts/gate.mjs --plan docs/superpowers/plans/2026-11-30-feature-ideas.md --task 4`. Expected: `RESULT: PASS`.

- [ ] **Step 5: Commit** with the message "Suggest an idea from the You tab".

---

### Task 5: Verification pass

Nothing new is built here. This task checks the finished branch end to end.

- [ ] **Step 1: Run every Verify command on the committed branch.** The gate only sees uncommitted changes, so run these directly:
  - `npm run build --workspace @scripta/shared && npm test --workspace @scripta/shared`
  - `npm run typecheck --workspace backend && npm test --workspace backend`
  - `npm run typecheck --workspace frontend && npm run lint --workspace frontend && npm test --workspace frontend`
  - `npm run typecheck --workspace mobile && npm test --workspace mobile && (cd mobile && npx expo-doctor)`

  Expected: all PASS.

- [ ] **Step 2: Web browser pass** on the worktree's dev stack, signed in as the dev admin account:
  1. Settings → Help shows "Report a bug" and then "Suggest an idea".
  2. Type into the bug sheet and close it, then open the idea sheet. It is empty, with the idea title and intro. Reopen the bug sheet: the draft is still there (Review Focus 4).
  3. Send an idea with a screenshot. The toast reads "Thanks — your idea was sent."
  4. Open `/admin/reports`. The tab reads "Inbox", the new row is labelled Idea with its thumbnail, and its mail link subject is "Your Atmyshelf idea".

- [ ] **Step 3: Device pass.** Dispatch `device-checker` on:
  - the You tab, where "Suggest an idea" sits under "Report a bug" and above Sign out
  - `/suggest-idea`, with the idea title, intro and placeholder, then a send
  - `/report-bug`, unchanged

  Then confirm the phone's send in the web `/admin/reports` as an Idea row.

- [ ] **Step 4: Record in the PR body** that the backend must deploy before or with the web build and the OTA, ideally in the same Deploy run as #465.
  - Don't wait for an error to show the order was wrong. An older backend accepts the new clients' reports but drops `kind`, so an idea is silently filed as a bug and alerted as "Bug report from …".
  - After the deploy, send one idea and confirm the inbox labels it Idea.
