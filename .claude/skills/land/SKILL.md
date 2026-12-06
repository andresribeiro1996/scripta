---
name: land
description: Land finished work on main — verify, commit, push, open or update the PR with auto-merge on, bring the main checkout up to date, and deploy only when asked. Run it unasked the moment the work the user asked for is done and verified; also when the user says commit, push, open a PR, merge, ship, deploy, or asks whether something is on main or live.
---

# Land

Everything reaches `main` through a PR, including "push it to main" — never push to `main` directly. Finished, verified work goes through step 6 without asking: the user has standing approval for commit, push, PR and auto-merge, and finds being asked "should I push / open the PR / merge?" a stall. Stop early only when the user said so: "just commit" stops at step 2, "don't merge" or "draft" at step 4. Merging never deploys; step 7 runs only when the user asks to deploy.

## 1. Verify

Run the Verify commands from the `AGENTS.md` of each package the branch touches (`git diff --name-only origin/main...HEAD` plus uncommitted files). Rebuild `@scripta/shared` first if `packages/` changed. Don't commit red.

## 2. Commit

Stage the files by name and commit in the same call — another session can sweep up staged files between calls. The body says why the change was needed; end with the attribution line from the session's instructions.

```bash
git add <files> && git commit -F - <<'EOF'
...
EOF
```

## 3. Push

```bash
git push -u origin HEAD
```

## 4. PR

`gh pr view --json number,url,state` — if there is none, `gh pr create --base main` with a short what/why body ending in the attribution line. A rendered mobile change whose device pass hasn't passed gets the line `Device check: pending` in the body; step 7 picks it up. Then call the `ccd_pr` `get_status` tool; if it doesn't report this PR, `bind_pr` it, and turn Auto-fix on with `set_monitor` (`auto_fix: true`, the PR's url) — the user has standing approval for it on every PR.

If the branch touches auth, tokens, OAuth, share links or visibility rules, run the `security-review` skill now and fix what it finds before merging. For a multi-task branch that hasn't had one, dispatch `branch-reviewer` and run `node scripts/codex-review.mjs branch <spec> [plan]` in the background, in parallel, and wait for both. Fix their blocking findings before step 5.

## 5. Auto-merge

Enable it as soon as the PR exists and any pre-merge reviews from step 4 have no open blocking findings, without waiting to be asked. The required `checks` run is the gate. The repo uses merge commits.

```bash
gh pr merge <n> --merge --auto
```

`--auto` merges the moment required checks pass. If GitHub refuses because auto-merge is disabled on the repo: when `get_status` shows every check passing, run `gh pr merge <n> --merge`; otherwise enable the app's auto-merge with the `ccd_pr` `set_auto_merge` tool and tell the user it will merge when CI is green. Never poll CI yourself (`gh pr checks` loops, sleep, ScheduleWakeup) — the app reports check results.

A device pass never holds the merge: `main` doesn't deploy, and step 7 checks the batch before anything reaches phones. A pass that is still running reports into a follow-up PR if it finds a bug.

If CI fails, dispatch `ci-fixer`. A PR that is only behind `main` still merges. When it conflicts, run the `sync_with_base_branch` tool (or merge `origin/main`), resolve, verify and push.

A stacked PR whose base is not `main` gets no auto-merge — `--auto` on an unprotected base merges at once with no CI. When its base PR merges, unasked: `gh pr edit <n> --base main`, check `gh pr view <n> --json mergeable` (CONFLICTING → merge `origin/main`, verify, push), then `gh pr merge <n> --merge --auto`.

## 6. After the merge

Bring the main checkout up to date so new worktrees and sessions there see the change. In its own call:

```bash
cd /Users/andreribeiro/Documents/scripta
```

then, only if `git status -sb` shows it on `main`:

```bash
git pull --ff-only origin main
```

Never stash, reset or check out anything there; if the pull refuses because of local changes, tell the user which files.

If the user wants it on their phone before a deploy, `node scripts/dev-phone.mjs` from the worktree.

## 7. Deploy — only when the user asks

Merging does not deploy. The backend (Railway), the web app (Cloudflare Pages) and the phone OTA update all deploy from the `production` branch, and only the Deploy workflow moves it:

```bash
gh workflow run deploy.yml
```

Before running it, run the deploy device pass below. It deploys the newest `main` commit whose CI passed (`-f sha=<sha>` picks one), refuses anything not on `main` or not green, and lists the commits going out in the run summary. Never push to `production` any other way. "Deploy" means only this workflow: backend, web and the over-the-air JavaScript update. "Release" means a deploy followed by an Android store build of `production` (see `mobile/AGENTS.md`): run the Deploy workflow, wait for it to succeed, then start the build. A deploy never starts a build. Migrations run when the backend boots, so one deploy runs every migration merged since the last. If the user wants to know it is live, dispatch `deploy-ops`.

### Deploy device pass

Per-PR device passes are skipped often, so the batch going out gets one before the OTA reaches phones.

1. `sha=$(git rev-parse origin/main)` after `git fetch origin`; pass `-f sha=$sha` to the workflow so the checked commit is the deployed one.
2. `git diff --name-only origin/production $sha -- mobile/` — no rendered files (screens, components, styles) → skip the pass.
3. Otherwise list the screens those files render, putting first the PRs in `git log --merges --format=%s origin/production..$sha` whose body says `Device check: pending`.
4. If this worktree is clean and its branch is merged (`git merge-base --is-ancestor HEAD $sha`), `git switch --detach $sha`; otherwise tell the user to deploy from a fresh session and stop.
5. Dispatch `device-checker` with this worktree, the screen list, and a screenshot directory. Keep it to those screens.
6. Pass → `git switch -` and run the workflow. A failure holds the deploy: report what broke and its PR, and let the user choose between fixing first and deploying anyway.

Report: the commit SHA, PR URL, merge state, whether the main checkout was updated, and, after a deploy, the Deploy run URL.
