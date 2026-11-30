---
name: writing-for-agents
description: Reference for writing anything an agent reads — a skill in `.claude/skills/`, an agent in `.claude/agents/`, an `AGENTS.md`, `CLAUDE.md`, or a doc reached by a pointer. Use when creating or editing one, or when a retro proposes a change to one.
---

# Writing for agents

The aim is a predictable _process_: the agent takes the same path every run, not the same output.

## Pointers and the two loads

A **pointer** is always-loaded text that names out-of-context material and the condition for reaching it: a skill's `description`, an `AGENTS.md` line naming a doc, a row in `CLAUDE.md`'s subagent table. Its _wording_, not its target, decides when the agent reaches the material. A must-have target behind a weak pointer is a variance bug: sharpen the wording first, inline the material only if that fails.

- Front-load the leading word; that is where the triggering happens.
- One trigger per **branch** (a distinct case the material handles). Synonyms for one branch are one branch written twice.
- Cut identity the body already carries.

Every always-loaded line spends **context load** on every turn. Material with no pointer spends **cognitive load** instead: the user is the index who must remember it exists.

**Invocation** is that trade for a skill:

- **Model-invoked** (no `disable-model-invocation`): the description is a model-facing pointer, loaded every turn. Choose it when the agent must reach the skill on its own, or another skill must call it.
- **User-invoked** (`disable-model-invocation: true`): zero context load, and no other skill can reach it. The description becomes a one-line human summary. `retro` and `improve-codebase-architecture` are this kind.

Reference that two user-invoked skills both need goes in a plain file outside the skill system that both point at.

## Information hierarchy

A document holds **steps** (ordered actions) and **reference** (rules and facts consulted on demand). Place each piece on a ladder by how soon the agent needs it:

1. In-file step.
2. In-file reference.
3. Disclosed reference: a sibling file (`REPORT.md`, `VOCABULARY.md`) or any doc behind a pointer, loaded only when the pointer fires.

**Disclosure test**: inline what every branch needs; push behind a pointer what only some branches reach. Reference left inline buries the steps, and attending to them becomes a coin-flip. Keep a concept's definition, rules and caveats under one heading. **Sprawl** — too long even when every line is live — is cured by the ladder, not by trimming words.

## Completion criteria

End every step on a checkable **Done when**. A vague bound ("understanding reached") invites premature completion, with attention slipping to the steps still ahead. Sharpen the bound first. Only if it stays fuzzy and you see the rush, hide the later steps behind a real context boundary — a subagent dispatch or a fresh session; an inline call clears nothing.

Demand drives legwork: "every caller accounted for" forces work that "list the callers" doesn't. The strongest criteria are checkable and exhaustive.

## Leading words

A **leading word** is a concept the model already knows that carries a whole region of behaviour in one token: _tight_ (a tight loop), _red_ (the loop goes red on the bug), _relentless_, _tracer bullet_. Repeat the token, never the sentence. Hunt for a triad or a sentence that gestures at one idea and collapse it into a word. An existing word recruits priors; a coined one costs definition tokens.

State the target behaviour. A prohibition drags the forbidden thing into context and makes it more available. Keep one only as a hard guardrail you can't phrase positively, paired with what to do instead.

## Pruning

- **One meaning, one place.** A second copy goes stale and inflates the meaning's rank. To reuse a rule, point at its home.
- **The environment is the source of truth.** A line restating `package.json`, a config file, the directory layout or `--help` is a cache that goes stale. Write the unwritten: the convention, the reason, the gotcha no config confesses.
- **Delete no-ops whole.** If removing a sentence wouldn't change what the model does by default, remove the sentence. A word too weak to beat the default (_be thorough_) is a no-op; the fix is a stronger word (_relentless_).
- Check every line for relevance. Without pruning the default is **sediment**: stale layers that settle because adding feels safe and removing feels risky.

**Done when** every line of the document survives the four checks above and every step ends on a criterion.
