# Feature ideas — design

2026-11-30

## Why

Beta testers can now report bugs (spec `2026-11-29-bug-reports-design.md`, PR #465, merged as b0e27702). The owner also wants their ideas: "what would make this better for you". Ideas stay **private between the tester and the owner**, exactly like bug reports.

Success means two things:
- A tester taps "Suggest an idea" on the phone or the website, writes a few lines, optionally adds a screenshot or sketch, and sends it.
- The owner sees it in the same Admin inbox as bug reports, clearly marked as an idea, and gets the same alert email.

## Goals

- A "Suggest an idea" entry right under "Report a bug":
  - mobile: a row in the You tab, just under "Report a bug"
  - web: a second row in Settings → Help
- It opens the same form as a bug report, with its own title, intro, placeholder and thank-you text. The message, the optional screenshot and the automatic build info all work as they do for bugs.
- Each submission is stored with a kind, `bug` or `idea`. **The entry point the tester taps sets the kind**, so testers never classify anything.
- One Admin inbox for both kinds:
  - Each row shows a Bug or Idea label.
  - The tab is renamed from "Bugs" to "Inbox".
  - Open/Done works the same for both kinds.
- The alert email subject says which kind it is: "Idea from …" or "Bug report from …".
- The privacy page covers ideas as well as bug reports.

## Non-goals

- Anything public: a shared ideas list, votes, comments, other testers seeing ideas.
- Replying inside the app. The owner replies by email, as for bugs.
- Filtering or sorting the inbox by kind, and statuses beyond open/done.
- A single "Send feedback" entry with a bug/idea picker (considered; see Approaches).
- Changing who can send (signed-in users only, as for bugs).

## Anti-goals

- Testers having to pick a category before they can type.
- An idea visible to anyone but the owner.
- Breaking bug reports sent by an app build whose JS predates this change (such builds send no kind).

## Approaches

1. **Two entry points, one inbox (picked by the owner).** Each entry point posts to the existing `/reports` pipeline with its kind. It costs one new field, new copy, and a label in the inbox, and testers never classify anything.
2. **One "Send feedback" entry with a Bug/Idea choice in the form.** It's one fewer row, but every tester makes a choice first, and the bug-specific copy ("what went wrong") has to become generic. Not picked.
3. **A separate ideas feature** with its own storage, inbox and email. It duplicates the whole reports module that just shipped. Rejected.

## Decided

- **Private** to the tester and the owner (owner).
- **Approach 1** (owner).
- The kind is set by the entry point. The idea form keeps the optional screenshot (owner agreed when picking approach 1).
- The Admin tab becomes **"Inbox"** (proposed with approach 1, which the owner picked).

## Constraints

- Build on the existing `reports` module; no new module, table, bucket or route.
  - One table, `bug_reports`, keeps its name. Renaming the table or the `BugReport` types is out of scope.
  - The kind is a new column, `kind TEXT NOT NULL DEFAULT 'bug'`, restricted to `bug` | `idea`.
- **Existing databases need a migration.**
  - `openReportsDb` only runs `schema.sql` (`CREATE … IF NOT EXISTS`), which never adds a column to an existing table.
  - Add a `PRAGMA table_info` check plus `ALTER TABLE ADD COLUMN`, following `applyTierlistsMigrations` in `backend/src/modules/tierlists/adapters/sqlite/connection.ts`.
  - Production has no `reports.sqlite` yet, because #465 is undeployed. Dev databases do, and production will once deployed, so the migration is needed either way.
- **A missing `kind` field means `bug`.** Android testers can run a JS bundle from before this change until their OTA arrives. An unknown kind value is a 400 with its own i18n key.
- **Multipart limits.** `backend/src/modules/reports/plugin.ts:22` caps parts at exactly today's 6 fields and 1 file. Adding `kind` moves the limits to 7 fields and 8 parts, and the test that pins the extra-field 413 moves with them.
- **One shared field list.** Both clients build the multipart from `reportFieldEntries` in `packages/shared/src/reports/format.ts`, so `kind` is added there once. `kind` belongs on `ReportFields` / `BugReport` / `ReportRow`, not on `ReportBuild`.
- **One rate limit** (10 per hour per user) covers both kinds.
- Account deletion already erases every report a user has; ideas are covered with no change.
- **Mobile ships by OTA.** No native dependency is added, and `mobile/package.json` and `app.json` stay untouched.
- **Deploy order.**
  - A backend from before this change accepts a report from the new clients but ignores `kind`. Real clients send at most 6 fields, because null build fields are skipped, and the old schema drops unknown fields. So an idea sent before the backend is live is silently filed as a bug, with a "Bug report from …" alert. Nothing fails, and nothing is logged.
  - So the backend must be live before the new web build and the OTA.
  - #465 isn't deployed yet. If this change goes out in the same Deploy run, nothing old ever sees the new clients.
  - If #465 has been deployed by then, the backend must finish deploying before Pages and the OTA.
- **Play Data safety needs no change.** The message, screenshot and diagnostics an idea carries are already declared as "Other user-generated content", "Photos" and "Diagnostics", all optional.

## Copy

English, with the pt-PT copy offered for the owner to check:

| Where | en | pt-PT |
|---|---|---|
| Row (mobile You, web Help) | Suggest an idea | Sugerir uma ideia |
| Web row hint | Something you'd like Atmyshelf to do? | Gostava que o Atmyshelf fizesse algo? |
| Web row button | Suggest | Sugerir |
| Title (web sheet, mobile screen) | Suggest an idea | Sugerir uma ideia |
| Intro | What would make Atmyshelf better for you? A sketch or screenshot helps. | O que tornaria o Atmyshelf melhor para si? Um esboço ou captura de ecrã ajuda. |
| Mobile placeholder | Your idea | A sua ideia |
| Thank-you toast | Thanks — your idea was sent. | Obrigado — a sua ideia foi enviada. |
| Alert email subject | Idea from {sender} | (English only, like the bug subject) |

Other copy that changes because the inbox now holds both kinds:

- **Backend `reports.invalidMessage`.** It currently reads "Describe what went wrong…". It becomes neutral:
  - en: "Write a message of up to {max} characters."
  - pt-PT: "Escreva uma mensagem com no máximo {max} caracteres."
- **New key `reports.invalidKind`:**
  - en: "Unknown report type."
  - pt-PT: "Tipo de comunicação desconhecido."
- **Admin page** (hard-coded English, as today):
  - Tab "Inbox".
  - Empty state "Nothing from testers yet." / "Bug reports and ideas from testers show up here."
  - Load error "The inbox didn't load."
  - Row labels "Bug" and "Idea".
  - The mailto subject follows the kind: "Your Atmyshelf bug report" or "Your Atmyshelf idea".
- **Privacy page.** The section is retitled "Bug reports and ideas", and its text says "a bug report or an idea" where it now says "a bug report". The email-copy sentence stays. The privacy date moves to the ship date.

## Left to the builder

- How the web sheet and the mobile screen take the kind: one parameterised component, a route param, or two thin routes. Use whatever reads simplest; it must not duplicate the form.
- How the Bug/Idea label looks in the admin row. Use an existing badge or chip style if there is one.
- Test placement. Each part needs coverage that matches its bug-report counterpart:
  - the shared field list
  - backend kind validation, the missing-kind default, the multipart limits and the alert subject per kind
  - the migration on an existing table without the column
  - the web row, sheet copy and submit kind
  - the admin label and the renamed tab (the labels pinned in `frontend/scripts/test-page-frame.mts:318`)
  - the mobile kind sent from each entry point
