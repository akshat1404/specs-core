# Run spec button

## Goal

Running a spec shouldn't mean typing commands. In VS Code, the user opens a spec file, clicks "Run spec", and a screen opens that shows each step as it happens, from reading the spec to the final result. Everything the terminal commands do today happens behind that one click.

## Requirements

- R1: Every spec file in `specs-core/specs/` shows a "Run spec" button at the top of the file in VS Code.
- R2: Clicking it opens a screen beside the spec and starts the whole flow: writing tests, approval, then building.
- R3: The screen shows each step as it happens, such as "Reading spec…", "Gathering requirements…", "Writing tests…", "Building: attempt 1/5…", and marks each step done when it finishes.
- R4: When requirements are gathered, the screen lists them.
- R5: When tests are ready, the screen shows them and the user approves or rejects each one there. The flow continues only after every test has an answer.
- R6: The screen ends with a clear result: passed or failed, and why it failed if it did.
- R7: If something goes wrong at any step, the screen says which step failed and shows the error, instead of hanging.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`, and a new `packages/vscode/` for the extension
- Must not change: `DESIGN.md`

## Notes

- The extension only displays and forwards the user's answers. All logic stays in `packages/cli/src/core/`, which reports progress as events that both the terminal and the extension can show.
- The terminal commands keep working as they do today.

## Out of scope

- Changing how tests are written or approved (for example, one requirement at a time). The screen shows today's flow.
- Publishing the extension to the VS Code Marketplace. Installing it locally is enough.
- Commits and writing results back into the spec.

## Result
- Commits: 9fac33e, a757447, e1fb43f, ec10fae, 9ff6bb4, 613e7f0
- Files changed: packages/cli/src/cli/index.ts, packages/cli/src/core/ (flow.ts, index.ts, loop.ts, tests.ts), packages/cli/test/flow.test.ts, packages/cli/test/helpers/fakeFlowProject.ts, packages/vscode/ (new), pnpm-lock.yaml
- R1 ✅  R2 ✅  R3 ✅  R4 ✅  R5 ✅  R6 ✅  R7 ✅
- Full suite: passed (130/130: 117 in packages/cli, 13 in packages/vscode)

## Summary
The whole flow now lives in `core/flow.ts`. `runFlow` reads the spec, has the tests written, asks for each approval, then builds, and reports every step as an event. The new extension in `packages/vscode/` adds the button, draws those events and sends back the answers. The terminal commands behave as before. `packages/vscode/README.md` explains how to install the extension locally.
The button and the passing path were also checked by hand in a real VS Code 1.150 window, using a fake agent. The flow has not been run with real Claude Code.
Behaviour to know: if a rejection leaves a requirement without a test, the run stops as failed and the user runs the spec again. Each click asks the agent to write tests, even if all were approved earlier. Closing the screen stops the run once the current command finishes. A command that never exits is not timed out.
Deviation: `pnpm-lock.yaml` is outside the Boundaries, but it has to list the new package. No new third-party dependency was added, so `src/vscode.d.ts` declares the few VS Code types used.
Workarounds: the cleanup in `extension.test.ts` was changed after the tests were proven to fail, because Windows would not delete a folder still used by a stopping agent. It now retries. No assertion changed. The extension tests use a fake `vscode` module.
