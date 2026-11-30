---
name: wizard
description: Turn steps only the user can do into an interactive bash wizard — dashboard clicks (Play Console, Cloudflare, Railway, Google Cloud), secrets and Railway variables, production DB reads over `railway ssh`, a one-off migration or cutover. Use when a handover would otherwise be three or more manual steps written out as prose.
---

# Wizard

A **wizard** is a bash script that walks the user through a manual procedure one stage at a time: it opens each URL, says exactly what to click and copy, takes the values, writes them where they belong, asks before anything irreversible, and shows how many stages are left. It replaces the numbered list of commands at the end of a session note.

[template.sh](template.sh) already carries the UX: progress, confirmation gates, hidden secret entry, idempotent `.env` upserts, `gh secret`/`gh variable` writes, `set_railway_var`, and a closing summary. **Your job is to scope the procedure and author its stages.** The library above the `STAGES` marker is shared by every wizard; change it only to fix it here, for all of them.

A wizard is built for one run: write it to the session scratchpad and give the user its absolute path. Commit one under `scripts/` only when the user wants a repeatable setup path.

## 1. Scope the procedure

List every manual step and every value captured on the way. Read the repo first:

- Setup: the package's `.env.example`, `.railway/railway.ts` (every Railway variable is a `preserve()` line there), `.github/workflows/*` (every `secrets.*`/`vars.*` is a value CI needs), `mobile/eas.json`.
- A migration or cutover: the current state, the target state, and the irreversible actions between them. A production read follows `.claude/agents/deploy-ops.md`: the agent writes the script, the wizard runs it.

A new Railway variable also needs its `preserve()` line in `.railway/railway.ts`. That is a repo edit you make and commit, not a wizard stage.

Show the user the ordered stages and the values each produces; they may add, drop or reorder.

**Done when** every stage is named in order, and for each value you know where the user gets it, where it goes (`backend/.env`, `mobile/.env.local`, a GitHub secret, a Railway variable, or nowhere), and whether it is secret.

## 2. Map each stage's journey

Write the exact path for each stage: the URL, what to click, where the value appears, which variable it fills — "Dashboard → Settings → API tokens → Create token → copy the value shown once". Where you don't know the current UI or command, check the docs or ask; a step you can't trace to a source stays out.

**Done when** every stage traces to instructions a stranger could follow.

## 3. Author it

Copy `template.sh` to the target path and replace the example stage with one `stage` per step, in dependency order. Set `TOTAL_STAGES` to match and `ENV_FILE` to the file the values belong in (it defaults to `.env` in the directory the wizard runs from).

Helpers: `stage`, `say`/`step`/`note`/`warn`, `open_url`, `ask`/`ask_secret`, `write_env`, `set_secret`/`set_var`, `set_railway_var`, `pause`/`confirm`, `finish`. Open the URL before asking for its value, take every secret with `ask_secret`, `write_env` every value that persists locally, `set_secret` only what CI reads, and `confirm` before every irreversible action — a production write, a deploy, a delete. Keep each stage to one task: `stage` clears the screen.

## 4. Verify and hand off

- `bash -n <script>`, then `shellcheck <script>` if it is installed.
- `chmod +x <script>`.
- Trace it statically instead of running it — it opens browsers and blocks on input. Every value from step 1 is captured and lands where step 1 said; every `set_secret` name matches a `secrets.*` reference.

**Done when** both checks pass and the user has the one command that runs it, with what each irreversible stage changes.
