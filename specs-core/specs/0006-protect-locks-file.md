# Protect the locks file

## Goal

Spec 0005 protects every file that holds approved tests, but not `specs-core/locks.json` itself. If the agent empties or edits it during a run, the next run would have nothing to protect. The record of what was approved needs the same protection as the tests.

## Requirements

- R1: During `specs-core run`, Claude Code is not allowed to edit or delete `specs-core/locks.json`.
- R2: After every attempt, if `locks.json` changed or was deleted, specs-core puts it back exactly as it was when the run started, and reports it like any other restored file.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`
- Must not change: `DESIGN.md`

## Out of scope

- Changes to `locks.json` made by `specs-core tests`, which is the only thing allowed to update it.

## Result
- Commits: 2fa94c3, 63112a5, c0df897
- Files changed: packages/cli/src/core/locks.ts, packages/cli/src/core/loop.ts, packages/cli/test/locks-file.test.ts, packages/cli/test/locks.test.ts
- R1 ✅  R2 ✅
- Full suite: passed (102/102)

## Summary
`locks.json` now joins the set of files that spec 0005 already protects. At the start of a run its exact bytes are copied into memory, so it gets the same `Edit(...)` deny rule, the same restore before the tests run, and the same reporting (progress line, next prompt, count in the final line). The prompt text now says that a restored file may be the record of approved tests.
The block was also checked by hand against real Claude Code 2.1.332 on Windows. It refused both an edit of `locks.json` and an `rm` of it in the shell.
Limits: if the project has no `locks.json` when the run starts, there is nothing to protect, and one created by the agent during the run is left in place. The progress and final lines keep the wording from spec 0005 ("approved tests", "approved test files"), even when only `locks.json` was put back.
Workarounds: two `0005/R1` tests in `locks.test.ts` expected the exact list of deny rules, so they were updated to include the new rule for `locks.json`. They still check the exact list.
