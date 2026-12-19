# Enforce locks during run

## Goal

A pass only means something if the tests that passed are the ones the user approved. During `specs-core run`, approved tests must stay exactly as approved: Claude Code should be blocked from changing them, and if a change gets through anyway, specs-core undoes it before the tests run.

## Requirements

- R1: During `specs-core run`, Claude Code is not allowed to edit any file that holds approved tests, as recorded in `specs-core/locks.json`.
- R2: After every attempt, if any of those files changed or was deleted, specs-core puts it back exactly as it was approved before running the tests.
- R3: When that happens, the progress output names the files, and the next attempt tells Claude Code that its changes to them were undone.
- R4: The final result says how many times files had to be put back.
- R5: If a locked file already differs from its lock before the run starts, the run stops and names the file, because the tests no longer match what the user approved.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`
- Must not change: `DESIGN.md`

## Notes

- For R1, use Claude Code's own permission rules to block edits to the locked files, rather than only asking in the prompt.
- R2 must not depend on Claude Code cooperating. It is the guarantee that holds even if R1 is bypassed.

## Out of scope

- Protecting test files that aren't in `locks.json`.
- Commits, write-back of results, and the full test suite at the end.

## Result
- Commits: 5f60c3f, a0f1663, e18778a, 364b68a
- Files changed: packages/cli/src/core/locks.ts, packages/cli/src/core/loop.ts, packages/cli/src/core/tests.ts, packages/cli/src/core/index.ts, packages/cli/src/cli/index.ts, packages/cli/test/locks.test.ts, packages/cli/test/locks.cli.test.ts, packages/cli/test/helpers/fakeProject.ts
- R1 ✅  R2 ✅  R3 ✅  R4 ✅  R5 ✅
- Full suite: passed (95/95)

## Summary
`runSpec` copies every file listed in `locks.json` (all specs, not only the current one) into memory before the run. If a file no longer matches its lock, the run stops there, before any test or agent call. After every agent call, changed or deleted files are put back from that copy, before the tests run. Editing `locks.json` during the run therefore has no effect on that run.
To block edits, specs-core writes a temporary Claude Code settings file with one `Edit(...)` deny rule per locked file, and adds `--settings "<file>"` to the end of `agentCommand`. This only happens when there are locked files. The rule was also checked by hand against real Claude Code 2.1.332 on Windows, which refused the edit.
`timesRestored` in the result counts attempts after which files were put back, not files. It is absent, and not printed, when the project has no locked tests. The lock functions moved from `core/tests.ts` to the new `core/locks.ts`.
The loop sketch in DESIGN.md skips the tests after a revert and goes to the next attempt. This spec says to put the files back and then run the tests, so the tests still run.
Limits: `agentCommand` must accept `--settings` at its end, so a chained command, or one with its own `--settings`, may not get the block. The restore still applies. `locks.json` itself is not protected.
Workarounds: none. The fake project helper gained options for locked files and agent edits; no existing test changed.
