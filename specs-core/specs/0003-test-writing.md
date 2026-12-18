# Test writing and approval

## Goal

`specs-core tests <spec-file>` gets a spec's tests written and approved before the loop runs. specs-core never writes tests itself. It acts as the interface between Claude Code and the user: it asks Claude Code to write the tests, checks what comes back, shows the tests to the user, and applies the user's decisions. The approved tests become the exact contract that `specs-core run` later makes pass.

## Requirements

- R1: Every requirement in the spec has at least one test. If any requirement has none, the tool says which ones are missing.
- R2: What to test comes only from the spec and `CLAUDE.md`. The existing code is only used to fit the tests into the project (file locations, imports, names), never to decide what the correct behaviour is.
- R3: Tests are highly specific, not vague, but still readable by a human.
- R4: Tests cover requirements both individually and together, to show how the system behaves as a whole.
- R5: Each test is shown to the user along with exactly which requirement(s) it tests.
- R6: Only tests that fail before the feature exists are shown.
- R7: The user approves or rejects each test. Approved tests stay in the project and are recorded in `specs-core/locks.json`. Rejected tests are removed. If a rejection leaves a requirement with no tests, the tool says so.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`, `packages/cli/package.json` (a terminal prompt library for the approval step, such as `@clack/prompts`, may be added)
- Must not change: `DESIGN.md`

## Notes

- R2, R3 and R4 are instructions for Claude Code when it writes the tests. Put the instructions specs-core sends to Claude Code in their own file inside `packages/cli`, separate from the code, so they can be read and improved without touching logic.
- Claude Code must not implement the feature while writing tests.

## Out of scope

- Enforcing the locks during `specs-core run`. That's the next spec.
- Running `tests` automatically from `run`. They stay separate commands for now.
- Rewriting rejected tests automatically. The user runs `specs-core tests` again instead.
- Temporary tests. Tests are written into the project's own test suite.
## Result
- Commits: 87ac40a, f93d42f, 00f3afe
- Files changed: packages/cli/src/core/tests.ts, packages/cli/src/core/loop.ts, packages/cli/src/core/index.ts, packages/cli/src/prompts/write-tests.md, packages/cli/src/cli/index.ts, packages/cli/package.json, packages/cli/test/tests.test.ts, packages/cli/test/tests.cli.test.ts, packages/cli/test/helpers/fakeTestsProject.ts, packages/cli/test/cli.test.ts
- R1 ✅  R2 ✅  R3 ✅  R4 ✅  R5 ✅  R6 ✅  R7 ✅
- Full suite: passed (55/55)

## Summary
Added `specs-core tests <spec-file>`. `prepareTests` in `core/tests.ts` reads the spec's requirements, renders the agent's instructions from `src/prompts/write-tests.md` (spec text, CLAUDE.md, already approved tests), and runs the configured `agentCommand`. It then scans test files (`*.test.*` / `*.spec.*`) for names like `0003/R1: ...` or `0003/R1,R4: ...`. A test is offered only if it sits alone in a file the agent created, names only requirements the spec has, and fails when run on its own (`testCommand` with `{filter}` set to the regex-escaped full name). Tests that break a rule or already pass are reported, and their new files deleted. Files that existed before the run are never deleted. `applyDecisions` records approved test files in `specs-core/locks.json` (spec, test name, requirements, sha256 of the file) and deletes rejected ones. Missing requirements are reported both before and after review; the command exits 1 if any remain.
The approval step uses `node:readline` with y/n per test, so no dependency was added. Answers that are not y/n are asked again; tests left unanswered when stdin ends count as rejected.
Design choices not in the spec: one test per file, so a single test can be removed and fingerprinted without editing source; multi-requirement tests use comma-separated IDs (`R1,R2`). The prompt lives in `src/prompts/` to stay inside the Boundaries, and `build` copies it to `dist/prompts/`.
Workarounds: none.
