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