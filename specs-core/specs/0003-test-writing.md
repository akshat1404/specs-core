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