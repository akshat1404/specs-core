# Natural test placement

## Goal

Spec 0003 made Claude Code put every test in its own new file, so specs-core could delete a rejected test by deleting its file. That forces a file layout on the user's project. Instead, tests should go wherever the project would naturally put them, while specs-core still guarantees that rejected tests are gone and approved tests are locked.

## Requirements

- R1: Tests are placed the way the project's conventions suggest, and a file may hold several tests, including tests that already existed.
- R2: Rejected tests are removed by Claude Code. specs-core then checks that none of their names match a test anymore, and reports any that are still there.
- R3: Removing rejected tests never changes or removes any other test.
- R4: `locks.json` records the fingerprint of each file that holds approved tests, so any later change to that file is noticed.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`
- Must not change: `DESIGN.md`

## Out of scope

- Enforcing the locks during `specs-core run`.
## Result
- Commits: 1d3378b, 9a0a71c, b9f3584
- Files changed: packages/cli/src/core/tests.ts, packages/cli/src/core/index.ts, packages/cli/src/prompts/write-tests.md, packages/cli/src/prompts/remove-tests.md, packages/cli/src/cli/index.ts, packages/cli/test/placement.test.ts, packages/cli/test/tests.test.ts, packages/cli/test/tests.cli.test.ts, packages/cli/test/helpers/fakeTestsProject.ts
- R1 ✅  R2 ✅  R3 ✅  R4 ✅
- Full suite: passed (79/79)

## Summary
The write-tests prompt now asks Claude Code to place tests where the project's conventions put them. A file may hold several tests, and tests may be added to existing files. `prepareTests` drops the one-test-per-new-file rule. It offers every spec test it finds, except tests this spec already has in `locks.json`.
Rejected tests are removed by Claude Code, using a new prompt file, `src/prompts/remove-tests.md`. specs-core takes a snapshot of every test file first. After the agent runs, specs-core puts back any test file whose other tests changed, were removed, or were added to. A test file that held no rejected test is put back if it changed at all, including new or deleted files. specs-core then rescans and reports every rejected name that still matches a test. specs-core never deletes a test file itself. `applyDecisions` is now async and takes approved test names instead of files.
`locks.json` now groups approved tests by spec: `{ "<spec>": [{ test, requirements, file, sha256 }] }`. `sha256` covers the whole file. Earlier specs' locks on files this run changed get the new fingerprint. New `findChangedLocks(cwd)` lists locked files that changed or are missing. It is not wired into `run` (out of scope).
Already-passing tests and tests that name unknown requirements now go through the same agent removal and checks. Deleting their file directly would remove other tests in a shared file.
Workarounds: none. Tests from spec 0003 that required one test per new file were removed or updated: "new file holding more than one test" and "spec test added to an existing file". Other 0003 tests now use the new lock format and approval by test name. The fake agent helper now supports plans per call, file deletion and a default removal mode.
