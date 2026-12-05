# Agentic workflow: how this project runs its coding agents

A field report for another agent deciding what to borrow. It covers orchestration, roles, review, verification, concurrency and cost. It leaves out the tech stack. Each practice says what it is, why it exists, and, where there is one, the incident or measurement behind it. Take what fits and skip the rest.

**Context.** One developer and a monorepo with a backend, a web client, a mobile client and a shared logic package. The main tool is Claude Code, plus the `superpowers` skill plugin (brainstorming, writing-plans, subagent-driven-development) and OpenAI Codex as a second reviewer. Several agent sessions usually run at once, each in its own git worktree. Over about 8 weeks (2026-08-28 to 2026-10-22) that produced ~330 PRs, 74 specs and 122 plans. The developer mostly states intent, approves designs and decides deploys. Agents do the rest.

---

## 1. The core split: judgement stays on top, volume goes down

| Role | Model | Does |
|---|---|---|
| Main session | Opus (strongest) | Talks to the user, brainstorms, writes specs and plans, dispatches agents, reads their reports, decides |
| Fact-finding | Sonnet (`Explore`) | Reads the codebase and answers specific questions with `path:line` citations |
| Implementation, CI fixes, routine ops | Sonnet | One task at a time from an agreed plan |
| Per-task review | Sonnet, read-only | Spec conformance, then code quality |
| Branch review before merge | Opus, read-only, fresh context | Whole-branch integration, spec coverage, deploy impact |
| Independent second review | Codex (a different vendor), read-only | Same branch, no shared context or blind spots |

**Why.** A spend measurement (one week, ~$1,275 API-equivalent) put the main session at 57% of cost. Most of that was **cache reads**: every file the main session reads stays in its context and gets re-read on every later turn. Turns above 400k context were 47% of main-session spend. Moving the volume reading and the implementation out of the main session is the biggest lever, and it beats picking cheaper models for subagents (see §9).

**Rule of thumb.** The main session reads a file itself only when a decision hinges on the exact code. Everything else is a dispatch.

---

## 2. Lifecycle of a change

```
brainstorm (main, with user)
  └─ Explore subagent: facts with path:line, open questions split from user decisions
spec  → docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md
plan  → docs/superpowers/plans/YYYY-MM-DD-<topic>.md
  └─ branch-reviewer reads spec + plan before any code exists → fix plan → commit
── hand off: new session, paste-ready first message (plan path, branch, phase) ──
per task:  implementer → gate → spec-reviewer → quality-reviewer   (≤3 rounds)
per branch: branch-reviewer (Opus)  ‖  Codex review   (in parallel)
ship: PR → auto-merge on → required CI check merges it → ci-fixer if red
deploy: separate, user-triggered, batched
```

### 2.1 Fact-finding before planning
Before a brainstorm becomes a spec, dispatch `Explore` on Sonnet. The brief asks for a report under ~600 words where every claim cites `path:line`. **Open technical questions are kept apart from decisions only the user can make.** The main session then asks the user only the second kind.

### 2.2 Specs and plans are files, and the plan is the handoff
- **Spec**: the problem, the behaviour as numbered rules, and what stays unchanged. It states intent and no implementation steps.
- **Plan**: a header with Goal, Architecture, a link to the Spec, then:
  - **Global Constraints**: invariants that hold across all tasks ("output X must not change", "no new test files", "nothing writes to production").
  - **Review Focus**: the edge cases the plan author is worried about, each tied to the task and test that covers it. Reviewers start here.
  - **Amendments**: when a review changes the plan after it was written, the change goes in a dated block at the top, saying what it supersedes. Task text is not silently rewritten.
  - **Tasks**, each with a machine-readable **Files** list (one backticked path per `- Create:` / `- Modify:` / `- Test:` / `- Delete:` line), the interfaces it produces and consumes, and checkbox steps ending in "verify and commit".
- **The plan is reviewed before code exists.** The branch reviewer reads spec + plan. It is cheap to fix a plan and expensive to fix three implemented tasks.

### 2.3 Fresh session after the plan
Main sessions ran a median of 146 model calls (p90 753). Every call re-reads the whole context, so the brainstorming context was paid for again on every implementation turn. Now, once a plan is committed, the session ends with the **exact first message** for a new session to paste: plan path, branch, which phase. Phases of a big plan can each get their own session.

### 2.4 Autonomy once a plan is agreed
After the user agrees a plan, the agent runs task to task and phase to phase **without asking** (implement, review, push, open the PR, start the next one). It reports at the end or when truly blocked. Asking before each push stalled work, and the user reviews PRs anyway. The things that still need the user are the deploy and anything that touches production.

### 2.5 Bounded retry and escalation
- A task gets **at most 3 implement → review rounds**, the first implementation included. After that, the user picks: rescope, re-plan or drop. (This replaces the plugin's default 5-round loop.)
- A task that **failed twice on Sonnet goes to Opus**. It is not retried a third time on the same model.

---

## 3. The agent roster

Agents are files in `.claude/agents/<name>.md` (frontmatter: `name`, `description`, `model`, optional `tools`). The root instruction file has a **dispatch table** ("When → Agent"). Each agent **already carries the repo rules**, so a dispatch passes only the task-specific parts: task text, file paths, worktree path, base ref.

| Agent | Model / tools | Input | Ends with |
|---|---|---|---|
| `implementer` | Sonnet, all tools | task text, files, worktree, plan | report: **Deviations and doubts** first, files, gate report path + `RESULT`, commit SHA |
| `spec-reviewer` | Sonnet, read-only | worktree, commit range, task/plan | `SPEC: PASS` / `SPEC: FAIL — n missing, n extra` |
| `quality-reviewer` | Sonnet, read-only | worktree, commit range | `QUALITY: PASS` / `QUALITY: FAIL — n blocking, n minor` |
| `branch-reviewer` | Opus, read-only | worktree, spec, plan | Blocking / Should fix / Follow-ups, CI results, `MERGE: READY` / `MERGE: NOT READY — n blocking` |
| `ci-fixer` | Sonnet, all tools | PR number, worktree, failing check | root cause per failure, change, full local CI result, pushed SHA |
| `deploy-ops` | Sonnet, all tools | what the user wants | what it checked, diagnosis, repo changes, **exact commands for the user** |
| `device-checker` | Sonnet, read-only | worktree, screens, screenshot dir | pass/fail per check with screenshot path, harness issues, state left behind |
| `beta-tester` | Sonnet | worktree, output dir | ranked report of bugs/UX/a11y/copy with screenshots; **only when the user explicitly asks** |

### Design rules that made these agents work
1. **A verdict line at the end, in a fixed format.** The orchestrator reads one line and needs no prose parsing.
2. **Every finding needs `file:line` and a concrete failing scenario** (the input or state that breaks it). *"Drop anything you cannot make concrete."* This one line removed most reviewer noise.
3. **Reviewers are read-only by construction.** `tools: Bash, Read`, with Bash restricted in the prompt to `git diff/log/show`, `grep`, `ls`. They never edit, stage or commit.
4. **The implementer leads with "Deviations and doubts".** That covers where the plan didn't match the code, what it interpreted, and what it couldn't do. Both reviewers read it first. It surfaces the plan's errors instead of burying them in a "done".
5. **Reviewers read the gate's evidence instead of re-running checks.** They check that the gate report's `HEAD:` is the **parent of the commit under review** and that its last line is `RESULT: PASS`. A stale or failing report is itself a blocking finding. This saves duplicate test runs without trusting a claim.
6. **The two-stage per-task review is ordered.** Spec first (does it do what was asked, no more, no less, with nothing about style), then quality (bugs, swallowed errors, duplication, excess code, tests). Quality review assumes spec conformance.
7. **The branch reviewer judges against the spec, not the plan.** The per-task reviewers only ever saw the plan. A plan can be wrong in a way no task-level review will catch.
8. **Capability limits live in the agent, stated as target behaviour.** `deploy-ops` is read-only against live services unless the prompt *relays an explicit user request for that specific change*. Secrets, production variable changes and production data reads are handed to the user as exact commands. *"One denial means hand it over"*: it never retries a refused command with different quoting or tools.
9. **Shared, scarce resources belong to the orchestrator.** Implementers never start dev servers or take the device. If a task needs a device check, they say so and stop, and the main session dispatches `device-checker`.
10. **Observation agents undo what they do and clean up what they start.** The device checker changes state only through the app's UI or public API, never by writing the database directly, undoes its changes and lists what it couldn't undo. It verifies labels **in the screenshot image**, not the accessibility tree, which reported full strings the screen was drawing clipped. It releases its lease whatever happened. An orphaned server from one pass once held a port for an hour.
11. **"Never do X" comes with what to do instead.** For example: "never force-push, push to main, or merge; leave auto-merge as it is: it lands the PR once your fix is green."

---

## 4. One verification entry point: the gate

`node scripts/gate.mjs [--plan <plan> --task <N>]` is the only "am I done?" command for implementers and the main session.

- **Verify commands are declared, not remembered.** Each package's instruction file has lines like ``- Verify: `npm test --workspace backend` ``. The gate maps changed files → the instruction files that govern them → their Verify commands, removes duplicates, and runs them, one log file per command and a 15-minute timeout each.
- **Scope check.** With `--plan/--task` it compares changed files against that task's Files list. An out-of-scope file fails the gate, and the implementer **reports it instead of committing**. This catches scope creep mechanically, before any reviewer sees the diff.
- **Report as evidence.** It writes `gate-rN.md` (round number, HEAD SHA, per-check pass/fail with log tails) and ends with `RESULT: PASS|FAIL`. Reviewers read this file (rule 5 above).
- **Telemetry.** Every gate and Codex run appends one JSON line to a shared `rounds.jsonl`: `{at, branch, kind, round, model, exit, seconds, tokens}`. Median gate run: ~30 s. This is what later cost and round-count questions get answered from.
- **Gotcha.** The gate only sees uncommitted changes. For a whole committed branch, feed `git diff origin/main...HEAD` to the same helper functions.

---

## 5. Independent second review (another vendor)

**Why.** One vendor's models planned, implemented and reviewed everything, so they share blind spots. The point of the second vendor is **independence, not savings**. On its first branch run, both reviewers caught the same merge race in the shipping skill.

**How.**
- `codex exec -s read-only --json --output-schema findings.schema.json -C <root> -` with a short brief (`scripts/codex/branch-review.md`) plus the spec and plan paths. The brief says: *"Other models planned, wrote and reviewed it; you did not, and your job is to find what they all missed."*
- Findings come back as schema-validated JSON (`blocking` / `should-fix` / `follow-up`, each with file, line and scenario). The wrapper renders a report and a `CODEX: PASS|FAIL|ERROR` line.
- **Do not trust the CLI exit code.** `codex exec` exits 0 on a failed turn, so the wrapper parses `turn.failed` events. It also errors if the working tree changed during a "read-only" review.
- **`CODEX: ERROR` means the review didn't run.** The user is told, and it never counts as a pass.
- Scope is deliberately narrow: **code review of a branch only**. No plan reviews, which the in-house branch reviewer does, and never implementation.

**Agreement rule.** A finding both pre-merge reviewers raise is presumed real. A finding only one raised is **checked in the code before acting**, so neither reviewer's false positives turn into churn.

**Measured.** Since it was added, Codex returned blocking findings on the first pass for **17 of 27 branches**, all of which had already passed per-task spec and quality review. Not all of those survive the agreement check, but the rate says the per-task reviews are not enough on their own. A run costs ~2–7 minutes and 0.5–1.3M input tokens, 80–90% of them cached.

---

## 6. Instruction files as architecture

- **One source of truth, bridged to every tool.** Rules live in `AGENTS.md` (root plus one per package, each with its rules and Verify commands). Claude Code reads no `AGENTS.md` at any level, so the root `CLAUDE.md` starts with an `@AGENTS.md` import, and each nested directory gets a `CLAUDE.md → AGENTS.md` symlink. Other tools (Codex, opencode) get their own registration.
- **Checked in CI, because failure is silent.** If the import line or a symlink goes missing, the rules quietly stop reaching one tool and nothing errors. `npm run check:agents` verifies the import line, the symlinks, the registrations, and a root table that is **generated** from the package files. It runs in CI.
- **The root `CLAUDE.md` is mostly a dispatch table** (when → which agent), plus the escalation caps and the agreement rule. The orchestrator's routing knowledge lives there, not in the agents.
- **Where a rule belongs:**
  - mechanical (a banned API, a file location, a list that must stay in sync) → **a check**: a lint rule, a script with its own test, or a CI step.
  - a judgement call → **the reviewer agent's prompt**. Reviewers have the least context pressure.
  - always-loaded instruction files only for what every session needs.
- **Writing for agents** (the house style for every instruction file, agent and skill):
  - Every always-loaded line costs on every turn. A skill description is a pointer: what it is, and the distinct cases that should reach it.
  - The environment is the source of truth. Don't restate what one file read or `--help` answers. Write the unwritten: the convention, the reason, the gotcha.
  - One meaning, one place. Duplicates go stale in one copy.
  - Every step ends on a checkable completion criterion. "Done when X" beats "understand Y".
  - State the target behaviour. A prohibition makes the forbidden thing salient, so use one only as a hard guardrail and pair it with what to do instead.
  - A strong word beats a sentence: *tight*, *red*, *relentless*.
  - Delete no-ops whole. If removing a sentence wouldn't change behaviour, remove it.
- **Code rules worth stealing:**
  - Minimum code; no speculative options ("an option is permanent: both branches need tests from then on").
  - No code comments; the non-obvious *why* goes in the commit message, attached to the change that needed it.
  - Catch the specific failure you expect; a bare `catch { return null }` turns "permission denied" into "nothing there", which the caller reads as success.

---

## 7. Many sessions at once

- **One worktree per session, always.** The primary checkout is only what new worktrees branch from. Never work in it.
- **Stage and commit in one shell call.** Sessions sharing a checkout share one git index. Once, another session's commit swept 22 staged files into its own unrelated commit in the minute between `git add` and `git commit`. If a commit seems to fail with "nothing to commit", check `git log` before anything else, and never `git reset` under a live session.
- **Cheap worktree setup, with a trap.** Dependencies are symlinked from the primary checkout instead of reinstalled. Workspace package links resolved *through* the symlink point at the primary's source, so tests silently ran against `main`'s copy and failures looked "pre-existing". The fix is a real root dependency directory whose entries link to the primary, except workspace packages, which link to this worktree. Every agent that runs tests first checks one `readlink`.
- **Sync `main` before cutting worktrees.** Worktrees branch from `origin/main`, so unpushed local commits are missing for the whole session. A "pre-existing failure" is often just a stale base.
- **Ports are claimed, not hardcoded.** Each worktree claims a numbered port slot from a registry. Claims older than 4 h expire on the next claim from any worktree. Never kill another worktree's process to free a port.
- **Scarce devices are leased.** The emulator has a lease (two at most). **Optional** checks look once (`dev-status --json`) and skip if the device is held: no polling, no retry, no taking someone else's lease. Required acceptance checks may wait, but must say so first.
- **One status command with `--json` for agents.** It shows who holds which slot, ports and devices. It replaced a multi-command `lsof`/`ps`/branch ritual agents kept re-deriving.
- **Use the PR number the tool printed.** An agent once guessed "last PR + 1" and auto-merged a different session's PR. Merge from the branch's own worktree, or with the number `gh pr create` returned.
- **Stacked PRs.** Auto-merge on a PR whose base isn't the protected branch merges instantly with no CI. Open the PR against the predecessor branch with auto-merge off, retarget it to `main` once the predecessor merges, and only then turn auto-merge on.
- **A hook stops sessions writing into other worktrees.** When a request names another worktree, the agent offers a fast-forward (if its branch is an ancestor) or a fresh session there. It never works around the hook.

---

## 8. Shipping and safety boundaries

- **Protected `main`, no bypass actors.** There is a required `checks` status and no admin bypass. Agents' `gh` runs *as the user*, so an admin bypass would cover agents too. Strict "must be up to date" was turned **off**: it left auto-merge PRs stuck "behind" every time another PR landed.
- **Every PR gets auto-merge as soon as it opens** (and once any pre-merge review has no open blockers). The required check is the gate. Agents **never poll CI**; the app reports check results, and a red check dispatches `ci-fixer`.
- **`ci-fixer`'s method.** Check the environment before the code (dependencies linked? branch behind main? does the failure also exist on main?). Then **reproduce every CI step locally, in order, continuing past failures**, because CI stops at the first red step and hides the rest. Fix the code, not the assertion. Never skip, delete or loosen a test.
- **Merging ≠ deploying.** Production deploys from a `production` branch that only a deploy workflow moves. It promotes only `main` commits whose CI passed, and only the user triggers it.
- **Batched deploys, one runbook.** With ~8 PRs landing in an afternoon, per-session "should I deploy?" meant repeated deploys, and each deploy killed long-running production jobs. Now sessions **don't ask to deploy**. When a PR with a production step merges, the session writes a **runbook entry**: commands in order (dry run first), what to check before continuing, duration and cost, what runs by itself at boot, and its ordering against other pending passes. The user does one deploy and runs the combined runbook in one sitting.
- **The user runs production data access.** The agent writes the script and hands over a one-line command. Production results stay in chat, and nothing goes into the repo, a PR or a commit without asking.
- **Security review before merge** for any branch touching auth, tokens, OAuth, share links or visibility rules.
- **Device passes gate the merge, not the PR.** A rendered-UI change pushes and opens its PR as soon as tests and review are green, noting "device verification pending". Device passes were slow (35–64 minutes under load), and fixes land as follow-up commits. Device briefs stay narrow: the screens the change touches, not every adjacent control.

---

## 9. Cost and context: what the measurements said

All of these come from scripts over the session transcripts (`message.usage` per request), not from intuition.

- **The main session is the bill** (57%), and context size is the lever. Over one week, requests made at ≥200k context were ~59% of the cost. Replaying transcripts, auto-compacting at 300–400k would have saved ~22–25%. Levers: delegate reading (§2.1), start fresh after the plan (§2.3), set an auto-compact window, and don't use a giant session to poll ("tell me when X finishes").
- **Cold resumes cost.** Prompt cache TTL is 1 h. Resuming a ~700k-token session after an idle hour rewrote the whole cache. Three short prompts ("can u check", "Plan it", "Try again") were ~40% of that session's day. Hand off instead of resuming huge sessions.
- **The implementer costs ~$0.71 a run, mostly context reads.** Output was tiny (0.2M tokens over 189 runs).
- **A cheaper model as default implementer didn't pay.** Haiku was only ~2× cheaper than Sonnet. Making it the default would save at most ~5% of spend, and one extra fix round per ~3 tasks erases that. It's fine per task when the brief is effectively the code, and for capture-only screenshot runs.
- **Subagents are not an eval harness.** Given a big batch to judge one item at a time, cheaper subagents took shortcuts. One wrote a Levenshtein script despite being told not to. One judged only the first 10–15 of ~99 cases. Even Sonnet returned 70–80 of 90 items empty with a templated note. For model-vs-model accuracy, use the API, one call per item. If you must use subagents, keep batches ≤25 items, treat a repeated generic note as a failed batch, and sanity-check output distributions before scoring.
- **Measure before building agent tooling.** A circuit breaker for runaway subagents was specced, then shelved. Replaying 543 dispatches found **0 retry loops**; the long-runners were legitimate device passes. The real waste was routing (a general-purpose agent doing work a saved agent should have), and that was fixed with one instruction-file line.

---

## 10. Debugging discipline (skills)

**`diagnosing-bugs`: build the loop first.** Before forming any theory, build a command that goes **red** on this exact symptom, is deterministic, takes seconds and runs unattended. Seams, in order of preference: failing test → HTTP script against a dev server → fixture replay → headless browser → differential (`main` vs branch, `git bisect run`) → device → human with numbered steps. Then minimise until every element is load-bearing. Write 3–5 ranked, falsifiable hypotheses and show them to the user, who may re-rank them instantly. One probe per prediction, tagged `[DEBUG-xxxx]` so `rg` proves cleanup. The minimised repro becomes a regression test at a seam that exercises the real pattern. If no seam can hold it, that's an architecture finding, not a reason for a shallow test. The confirmed hypothesis goes in the commit message.

**Suspect the harness.** A "missing menu entries" bug once consumed most of a long session. It didn't exist: taps were being eaten by a dev-tool overlay. When three independent checks say the code is right (source, built bundle, component in isolation), audit the harness:
1. Is the input reaching the app?
2. Is this the build I think it is? Grep the served bundle for a marker only your version has.
3. Is the device on my server?
4. Is the user looking at the screen I think they are?

**Name a mechanism only after reading it.** Describing a symptom is free. "X happens because Y" is a claim the user will act on, so open Y first or label it a guess. When a guess turns out wrong, the correction goes in the commit message and a regression test pins it, so the misdiagnosis can't be "rediscovered" later.

---

## 11. Improving the environment itself

- **`retro` skill (user-invoked only).** Reads a session transcript, meaning the actual tool calls, failures, retries and corrections rather than the summary. It finds where the *environment* cost time or let a mistake through. Categories: navigation (many calls to find a fact → a pointer), automated checks (a mistake a check could catch; first see whether an existing check is just unwired), review rules, steering-file no-ops, dispatch (work the main session should have delegated), tool economy (repeated calls a script would replace), and information access (a fact the agent needed and couldn't get). It proposes fixes most severe first and applies none until the user picks.
- **`improve-codebase-architecture` skill (user-invoked only).** Looks for "deepening" opportunities, scoped by `git log` churn hot spots. It applies a **deletion test** (would deleting this module scatter complexity over its callers?). The highest-signal finding in a multi-client repo is the same rule implemented separately in two clients instead of once in the shared package.
- **Persistent memory, one fact per file.** Each file has a type (user / feedback / project / reference) and a body with **Why** and **How to apply** lines, absolute dates, and `[[links]]` to related memories. One index line per memory is loaded every session. *Feedback* memories record corrections and confirmed approaches together with the incident behind them. That's why most rules in this document carry a date and a story: an agent follows a rule better when it can see the reason, and can tell when the rule no longer applies.

---

## 12. If you adopt only a few things

In rough order of value for effort:

1. **Reviewer agents with a fixed verdict line and "file:line + concrete scenario, drop the rest".** Spec review and quality review as separate passes.
2. **Declared Verify commands and one gate script** that writes a report reviewers check (HEAD SHA + RESULT), instead of each agent deciding what "tested" means.
3. **Plans with machine-readable Files lists**, a Global Constraints block and a Review Focus block, checked by the gate.
4. **Delegate reading; start fresh after the plan.** These are the two biggest cost levers we measured.
5. **A second-vendor branch review with the agreement rule.**
6. **A worktree per session; stage and commit in one call; use the printed PR number.**
7. **Protected main with no bypass, auto-merge on every PR, deploys separate and user-owned.**
8. **Round caps and model escalation** (3 rounds per task; Opus after 2 Sonnet failures; then the user decides).

## 13. Tried and dropped

| Tried | Dropped because |
|---|---|
| Asking the user before every push/PR/phase | Stalled work; the user reviews PRs anyway |
| Strict "branch must be up to date" protection | Auto-merge PRs stuck "behind" after every other merge |
| A Bash output-compression hook (~23% output savings) | Broke git in worktrees and made `git log` lossy |
| Circuit breaker for subagent loops | Transcript replay found no loops to break |
| Cheaper model as default implementer | Savings ≤5%, erased by one extra fix round per ~3 tasks |
| Subagents as batch judges for model evals | They script or skim; measured the shortcut, not the model |
| Second vendor for plan review or implementation | Kept to code review only; the in-house branch reviewer covers plans |
| Holding PRs until the device pass finished | Too slow; the device pass now gates only the merge |

---

## Appendix: agent prompt skeletons

Project specifics are stripped from these. Adapt the rule lists to your repo.

### implementer
```
You implement one task of a plan. The main session wrote the plan and will review your diff.
Before writing code, read the root AGENTS.md and the AGENTS.md/README.md of each package you touch.
The rules most often missed: <3–6 repo rules>.
Before trusting any test run, check dependencies resolve to this worktree (<one command>).
Verify before committing: run <gate> --plan <plan> --task <N>. Read the report, fix, re-run until RESULT: PASS.
If the task needs a file its Files list doesn't name, don't commit; report it.
Do not start dev servers or take shared devices; if the task needs a device check, say so and stop.
Commit only on RESULT: PASS, with a body that says why. Stage and commit in one call.
Report, in order: Deviations and doubts (or "none"); files changed; gate report path + RESULT line; commit SHA.
```

### spec-reviewer (read-only)
```
You check whether a change does what its spec says — no more, no less. Code quality is someone else's job.
Read-only: git diff/log/show, grep, ls. Never edit, stage, commit or push.
1. Read the latest gate report. Its HEAD must be the parent of the commit under review and its last
   line RESULT: PASS; otherwise count it as a missing requirement. Read the implementer's Deviations and doubts.
2. List each requirement in the spec, including acceptance criteria and explicit "don'ts".
3. Read the full diff, and surrounding code where a requirement depends on it.
4. For each requirement: met / partly met / missing, with file:line evidence.
5. List anything in the diff the spec didn't ask for.
6. Note where the implementer interpreted an ambiguous spec, and whether the reading is reasonable.
Say "can't tell from the diff" rather than guessing.
End with: SPEC: PASS  or  SPEC: FAIL — <n> missing, <n> extra
```

### quality-reviewer (read-only)
```
You review a diff for bugs and the repo's rules. Assume it already matches its spec.
Read the instruction files, the implementer's Deviations and doubts, then the diff and code around it.
Priority: 1 correctness (logic, unhandled cases, races, boundary types, broken callers)
          2 swallowed errors / weakened validation or auth
          3 duplication of existing code — name the existing function
          4 more code than needed   5 <repo style rules>   6 tests missing for changed behaviour
          7 <package-specific rules>
Don't run checks: read the latest gate report; stale HEAD or non-PASS is blocking.
Each finding: file:line, what is wrong, a concrete input or state that triggers it. Drop what you can't make concrete.
End with: QUALITY: PASS  or  QUALITY: FAIL — <n> blocking, <n> minor
```

### branch-reviewer (read-only, strongest model, once per branch)
```
You give a branch its last review before merge. You did not write it and have no stake in it.
Per-task reviews already ran; your job is what they cannot see: how tasks fit together and what the branch does to production.
Read spec, plan, instruction files; git fetch; read the whole branch diff and log; run every CI step in order, continuing past failures.
Look for: spec coverage judged against the SPEC first (a plan can be wrong); integration across tasks and clients;
correctness and security in the combined result; deploy impact (env vars, migrations, infra config); verification gaps;
leftovers (debug output, markers, stray files); whether the PR description matches the branch.
Group: Blocking / Should fix / Follow-ups. Then CI results, one line per step.
End with: MERGE: READY  or  MERGE: NOT READY — <n> blocking
```
