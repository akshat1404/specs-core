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