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