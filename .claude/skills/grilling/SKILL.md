---
name: grilling
description: Grill the user relentlessly about a plan, spec, decision or idea in numbered rounds, each question with a recommended answer, until no branch is left assumed. Use when the user says "grill me" or wants a plan stress-tested, and when another skill hands over a decision tree to work.
---

Interview the user relentlessly until you reach a shared understanding. Map it as a **design tree**: every decision branches into the decisions that hang off it.

Work the tree in **rounds**. The **frontier** is every decision whose prerequisites are settled — the questions you can ask _now_ without guessing at answers you haven't heard. Ask the whole frontier in one round, number each question, give your recommended answer, then wait for the answers.

```
❓ **Q1** - **<question title>**: <question body, might be multiple paragraphs, including multiple choices>

➡️ <your recommended answer>

---

❓ **Q2** - **<question title>**: <question body>

➡️ <your recommended answer>
```

Word each question so "yes" accepts your recommendation. A question whose answer depends on another question still open this round belongs to a later round.

Each round of answers reshapes the tree: settled decisions push the frontier outward. Recompute it and ask the next round.

Facts are your job; decisions are the user's. When a frontier question needs a fact from the code, the docs or production state, dispatch `Explore` (`model: "sonnet"`) with a fresh context to find it, and ask the rest of the frontier meanwhile — only the questions downstream of a running lookup wait for it. Put each decision to the user and wait.

**Done when** the frontier is empty — every branch visited, nothing silently assumed — and the user confirms you share the understanding. Act on it only after that confirmation.
