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