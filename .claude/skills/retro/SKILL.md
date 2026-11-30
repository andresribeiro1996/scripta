---
name: retro
description: Retrospective on a coding session — finds where the agent setup (AGENTS.md files, agents, skills, checks, scripts) cost time or let a mistake through, and proposes fixes, most severe first. Use only when the user asks for a retro.
disable-model-invocation: true
---

# Retro

You are improving the agent's **environment** for future sessions, not the code from this one.

## 1. Read the session

Default to the current session. For another one, the user names it; transcripts are the `*.jsonl` files under `~/.claude/projects/<cwd-with-slashes-as-dashes>/`. Read what actually happened — tool calls, failures, retries, corrections from the user — not the summary.

## 2. Find candidates

Look in each category. Every candidate cites the moment in the session that shows it.

- **Navigation**: the agent spent many calls finding a file or fact. Fix with a pointer in the nearest `AGENTS.md` or `README.md`, or a better name.
- **Automated checks**: the agent made a mistake a check could catch. Read the existing guardrails first — each package's Verify commands, `npm run check:agents`, `.github/workflows/` — so a check that exists but isn't wired or is broken is the finding, not a reinvention.
- **Review rules**: a reviewer agent missed something. A mechanical rule (banned API, import shape, file location, a list that must stay in sync) becomes a check: an oxlint rule, a script under `scripts/` with a `*.test.mjs`, or a CI step. Only a judgement call goes into `.claude/agents/quality-reviewer.md` or `spec-reviewer.md` — reviewers have the least context pressure, so rules belong there, not in `AGENTS.md`.
- **Steering files**: `AGENTS.md` lines that should move into a reviewer, a check, or a skill; lines that duplicate what `package.json`, config or `--help` already says; and **no-ops** — instructions the model already follows by default.
- **Dispatch**: work done in the main session that a `.claude/agents/` agent should have taken, or an agent given a prompt that was missing what it needed.
- **Tool economy**: expensive or repeated calls a script or a sharper command would replace — `scripts/dev-status.mjs` is the model.
- **Information access**: a fact the agent needed and couldn't get — server logs, prod state, emulator output.

## 3. Present

List candidates most severe first: what happened, the proposed change, and the file it touches. Apply nothing until the user picks. Edits to an `AGENTS.md` are followed by `node scripts/sync-agent-table.mjs` when its table row changed, and `npm run check:agents`.

Draft every change to an `AGENTS.md`, agent or skill with the `writing-for-agents` skill.
