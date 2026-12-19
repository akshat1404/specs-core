# specs-core: Design

`specs-core` is a tool for **loop-driven development**: you describe a change as a spec, approve the tests that prove it, and a deterministic loop drives a coding agent (Claude Code) until those tests pass. You read the spec and the result, not the code.

This document records the decisions made so far. Open questions are listed at the end.

## Core idea

Prompting an agent and then reviewing its code doesn't scale: the review becomes the bottleneck, and the agent's own claim that it's "done" can't be trusted. `specs-core` moves the human's effort to the two places where it matters most:

1. **Before the work:** writing the spec and approving the tests.
2. **After the work:** reading a short, verified result.

Everything in between is run by a **loop written in code**, not by the agent. The loop calls the agent, runs the tests itself, checks the agent didn't cheat, and decides whether to retry or stop. Pass, fail, retry and stop are always decided by the tool, using real test results and git, never by what the agent says.

## Scope

- **JavaScript and TypeScript projects only**, for now. Other ecosystems (Go, Python) can be added later without changing the design.
- **Claude Code** is the only supported agent, for now.

## Where things live

`specs-core` is a CLI (command-line tool) published to npm. The `specs-core` repo holds the tool's source code. It is never copied into apps.

A consumer app runs `npx specs-core init`, which creates a single folder beside the app's code. (`npx` runs an npm package without installing it permanently.) Everything the tool needs lives in that one folder:

```
my-app/
├── src/
├── tests/                     ← the app's own tests (permanent spec tests land here)
├── CLAUDE.md                  ← repo-wide coding standards and practices
└── specs-core/
    ├── config.json            ← repo-wide settings, auto-created
    ├── locks.json             ← fingerprints of approved tests
    └── specs/
        ├── 0001-add-login.md
        ├── 0002-fix-parser.md
        └── 0003-new-cache.md
```

**`CLAUDE.md` vs specs.** Repo-wide coding standards and general practices go in `CLAUDE.md`, which Claude Code reads automatically at the start of every session. A spec contains only information about one task.

## Specs

Specs are numbered Markdown files in `specs-core/specs/`, one per task, kept as history in order (like database migrations).

**Only the parts the tool must read have a fixed format. Everything else is free-form.**

```md
# New cache layer

## Goal
Free-form: what should be true when this is done, and why.

## Requirements
- R1: Cached values can be read back.
- R2: Old entries expire.

## Boundaries
- May change: src/cache/
- Must not change: src/api/

## Out of scope
Free-form: things the agent should not attempt.
```

- **Requirements (fixed, required).** Each requirement is one short statement of intent, in plain language, the way a user would naturally say it: "running it twice is safe", not "exits with code 0 and leaves config.json byte-identical". Each has an ID (R1, R2, ...) that tests and results refer back to.
- **Boundaries (fixed, optional).** If present, the tool enforces them with a git check after every attempt. If absent, there's no file restriction.
- **Goal, Out of scope and any other notes (free-form).** These are for the agent and for humans.
- **Test mode (optional).** A spec can declare `tests: temporary` at the top. The default is permanent (see Tests).

### Where precision comes from

Users write requirements as intent, because writing precise, testable criteria is harder than writing a prompt, and nobody would use a tool that demands it. Precision is added in the test-writing phase instead:

1. **The agent turns each requirement into concrete tests**, each with a one-line plain-English description, e.g. R2 "old entries expire" becomes "an entry is gone after its TTL passes".
2. **When a requirement is too vague to test, the agent asks a clarifying question** instead of guessing.
3. **The user approves the tests**, one y/n answer per test. Reading and approving a concrete description is much easier than writing one.

**The approved tests are the precise contract, not the requirements.**

### Which spec runs

By default, the loop runs **the latest spec that isn't done**. A spec is "done" once it has a Result section. If an earlier spec is unfinished, the tool asks which one you mean instead of silently skipping it.

### What gets written back after a run

Two sections are appended to the spec, kept visibly separate:

```md
## Result (written by the tool, verified)
- Commits: a3fcace, 385ab20
- Files changed: src/cache/store.ts, src/cache/expiry.ts
- R1 ✅  R2 ❌ (attempt limit reached)
- Full suite: passed

## Summary (written by the agent)
What changed and why, in a few lines.
Workarounds: any mock, skip or special case used.
```

- **Result** comes from git and the test runner, so it can be trusted without reading code. Commit IDs link the spec to exactly the code it produced.
- **Summary** explains intent and must declare any workaround. It is a claim, not a verified fact. If it contradicts the Result, the Result wins, and the contradiction is a red flag.

The spec file therefore becomes the complete record: what was asked, what was verified, and what the agent says it did. There is no separate report file.

## Config

`specs-core/config.json` is created automatically on first run, and holds only settings true for the whole repo:

```json
{
  "testCommand": "npx vitest run -t \"{filter}\"",
  "maxAttempts": 5
}
```

- **`testCommand`** runs only the tests whose names match `{filter}`, which the tool replaces with the spec's ID (e.g. `0003/`). It is auto-detected from the project (Vitest or Jest), and the user only edits it if the guess is wrong.
- **`maxAttempts`** is how many implement-and-test rounds the loop tries before stopping and reporting back.

Task-specific settings, like which files may change, belong in each spec, not here.

## Tests

### Naming

Every test name carries its spec ID and requirement ID, e.g. `0003/R2: entry is gone after its TTL passes`. A test covering several requirements lists them with commas, e.g. `0003/R1,R2: ...`. This is how the tool maps tests to specs and results to requirements.

### Which tests run

- **During the loop:** only the current spec's tests, for speed.
- **Once at the end:** the full suite, to catch regressions elsewhere. A full-suite failure doesn't block the spec. It is reported in the Result section.

### Permanent vs temporary

- **Permanent (default).** Tests are added to the app's own test suite and use the app's own runner. They keep guarding the spec after it's done, so a later change that breaks it is caught. The tool assumes the app's test setup exists.
- **Temporary (opt-in per spec).** For one-off work like migrations or spikes (throwaway experiments). The tool does not assume any test setup:
  1. It creates an isolated copy of the repo with a **git worktree** (a second checkout of the same repo in another folder).
  2. It installs the app's dependencies there itself, using the package manager detected from the lockfile (`package-lock.json` for npm, `pnpm-lock.yaml` for pnpm, `yarn.lock` for Yarn).
  3. It adds its own test runner (Vitest) in that copy only, never touching the app's `package.json`.
  4. It runs the tests there, then deletes the worktree.

  Dependencies are cached between runs so fresh installs stay fast.

### Writing and approval

`specs-core tests <spec-file>` gets a spec's tests written and approved before the loop runs. specs-core never writes tests itself: it asks Claude Code to write them, checks the result, shows the tests to the user, and applies the user's decisions.

- **Instructions** sent to Claude Code live in their own file, `packages/cli/src/prompts/write-tests.md`, separate from the code, so they can be improved without touching logic.
- **Tests go wherever the project's conventions say**, several per file if that's natural. specs-core doesn't dictate a file layout.
- **Checks before showing anything:** every requirement must have at least one test, a test may only name requirements the spec has, and each test must **fail before implementation**. A test that already passes proves nothing, so it's reported and removed the same way as a rejected test.
- **Approval is a y/n question per test.** Each test is shown with its description and the requirement(s) it covers. An interactive checkbox list may replace this later.
- **Rejected tests are removed by Claude Code, and verified by specs-core.** specs-core asks the agent to delete them, then confirms none of their names match any test anymore. If a rejection leaves a requirement with no test, the tool says so, and the user runs `specs-core tests` again.

Each approved test is recorded in `specs-core/locks.json`, grouped by spec, with its test name, requirements and the **fingerprint** of the file it lives in (a sha256 hash, a short code computed from the file's contents). If the agent later edits an approved test, the fingerprint no longer matches and the tool detects it. Locks from earlier specs are kept, because approved tests keep guarding their spec permanently.

## The loop

The loop lives in the tool's own code (`packages/cli/src/core/loop.ts`) and runs as a normal Node process when the user runs `specs-core run`. It is **not** in Claude Code, not in the consumer's repo, and not in a prompt. Anything in a prompt is a request the agent can ignore. Code is enforced.

```ts
if (locksBroken()) stop();                            // approved tests changed before the run?
for (let attempt = 1; attempt <= config.maxAttempts; attempt++) {
  await runAgent(spec, lastFailures);                 // `claude -p`, with edits to locked files denied
  restoreChangedLocks();                              // put back any approved test the agent changed
  if (boundariesBroken(spec)) { revert(); continue; } // forbidden files touched? (planned)
  const result = await runTests(spec.id);             // filtered test command, always on approved tests
  if (result.allPassed) break;
  lastFailures = result.failures;                     // real failures go into the next attempt
}
await runFullSuite();                                 // one regression check
writeResult(spec);                                    // append the Result section
```

`claude -p` is Claude Code's headless mode: it runs non-interactively, does the work, and exits. A **child process** is a program the tool starts and waits for.

## Preflight

Before every run, the tool checks its assumptions and stops with a clear message naming anything missing:

1. The project is a git repository (needed for commits, diffs and boundary checks).
2. Claude Code is installed and logged in (`claude` is on the PATH, the list of folders the shell searches for commands).
3. Node.js is installed.
4. The working tree is clean (no uncommitted changes), so the agent's changes can be told apart from the user's.
5. Dependencies are installed. If not, the tool runs the project's install command itself and only stops if that fails.
6. For permanent tests: the app's test runner can filter tests by name.

## Repo layout

There are two separate git repositories, each with its own history and CI.

### specs-core (the tool)

`github.com/akshat1404/specs-core`, managed with pnpm workspaces.

```
specs-core/
├── DESIGN.md
├── README.md
├── package.json              ← root: pnpm workspace, shared scripts
├── pnpm-workspace.yaml
├── .gitignore                ← ignores specs-core-playground/
└── packages/
    └── cli/                  ← published to npm as `specs-core`
        ├── package.json      ← "bin": { "specs-core": ... }
        ├── src/
        │   ├── cli/          ← terminal layer: commands, prompts, printing
        │   └── core/         ← the logic: loop, agent, tests, spec, git, locks, preflight
        └── test/             ← the tool's own tests
```

**`core/` never prints or prompts.** It takes inputs and returns results. `cli/` is the thin layer that talks to the terminal. This keeps the loop reusable by other front ends later (a VS Code panel, a GitHub Action) without changes. It stays one package until a second consumer actually exists.

### specs-core-playground (the test app)

`github.com/akshat1404/specs-core-playground`: a React app (Vite, React, TypeScript, Vitest, React Testing Library) used as a realistic consumer for trying the tool. It has its own CI, which runs its tests and build.

- **On disk**, it is cloned inside the `specs-core` folder and listed in specs-core's `.gitignore`, so neither repo's history contains the other.
- **It is not part of the pnpm workspace.** The local CLI is linked into it with `pnpm link`, so the playground uses whatever version of the tool is checked out.
- **Each experiment runs on its own branch** (e.g. `spec/0001-xyz`), never on `main`. `main` stays at a known-good state. Resetting means switching back to `main` and deleting the experiment branch.
- **Pushing an experiment branch** lets the playground's CI independently confirm that what the loop reported as passing really passes on a clean machine.

## Milestones

1. **Preflight + `init`.** Create `specs-core/config.json` with an auto-detected test command, and run the preflight checks.
2. **`run` loop.** Using hand-written tests, prove the deterministic loop: call Claude Code, run filtered tests, enforce locks and boundaries, retry, stop.
3. **Write-back.** Append the Result and Summary sections to the spec.
4. **Test writing + approval.** The agent writes tests from the spec, and the user approves them in the terminal.

Test writing comes last on purpose. The loop is the heart of the paradigm and can be proven first with hand-written tests.

## Open questions

- **Loop details.** What "revert" means after a boundary violation, and how failures are summarized for the agent.
- **Home for temporary tests before approval.** They need to be visible for approval before the loop runs. One option is `specs-core/tests/<spec-id>/`, deleted once the spec is done.
- **`CLAUDE.md` integration (parked).** The tool may write its own instructions into `CLAUDE.md`, only inside a clearly marked block (e.g. between `<!-- specs-core:start -->` and `<!-- specs-core:end -->`), so it never touches what the user wrote.
- **Other front ends (later).** A VS Code panel or web view for approval, as thin wrappers around the same CLI.