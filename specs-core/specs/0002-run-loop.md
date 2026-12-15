# Run loop

## Goal

`specs-core run <spec-file>` keeps asking a coding agent (Claude Code by default) to implement a spec until the spec's tests pass, or it gives up. The loop decides pass or fail from real test results, never from what the agent says.

## Requirements

- R1: It only runs the tests that belong to the given spec.
- R2: If the spec's tests already pass before the agent does anything, it says so and doesn't call the agent.
- R3: The agent gets the spec, and on every retry it also gets what went wrong last time.
- R4: It stops as soon as the tests pass.
- R5: It gives up after the number of attempts set in the config.
- R6: It shows progress while it runs, and makes it clear at the end whether the spec passed.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`
- Must not change: `DESIGN.md`

## Out of scope

- Choosing the spec automatically. The file path is given.
- Locks, boundary checks, commits, and writing results back into the spec.
- Preflight checks.