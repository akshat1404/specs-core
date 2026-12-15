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

## Result
- Commits: 59d8189, 7cfacc0, 820016c
- Files changed: packages/cli/src/core/loop.ts, packages/cli/src/core/index.ts, packages/cli/src/cli/index.ts, packages/cli/test/run.test.ts, packages/cli/test/run.cli.test.ts, packages/cli/test/helpers/fakeProject.ts, packages/cli/test/cli.test.ts
- R1 ✅  R2 ✅  R3 ✅  R4 ✅  R5 ✅  R6 ✅
- Full suite: passed (25/25)

## Summary
Added `runSpec({ cwd, specPath, onEvent })` in `core/loop.ts`. It reads the spec ID from the file name (`0002-...` gives `0002`), loads `specs-core/config.json`, and runs `testCommand` with `{filter}` replaced by `0002/`. If the tests already pass, it returns `already-passing` without calling the agent. Otherwise it calls the agent up to `maxAttempts` times, and stops as soon as the test command exits 0. The agent's exit code is reported but never decides the outcome. The agent gets the prompt on stdin: the spec text, and on each retry the output of the previous failing test run. `core/` reports progress through `onEvent`. `cli/index.ts` prints each step and ends with `PASSED: ...` (exit 0) or `FAILED: ...` (exit 1). Missing spec ID or config errors print to stderr and exit 1.
The agent command is a new optional `agentCommand` config key, so tests can swap in a fake. It defaults to `claude -p --permission-mode acceptEdits`, because plain `claude -p` cannot edit files in headless mode. `init` does not write the key.
The loop lives in `core/loop.ts`, not `src/loop.ts` as the DESIGN.md loop section says, because the repo layout section and CLAUDE.md put all logic in `core/`.
Workarounds: the test in `packages/cli/test/cli.test.ts` that asserted `run` prints "not implemented yet" contradicts this spec, so it was removed. Its replacement is in `run.cli.test.ts`.
