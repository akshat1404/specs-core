# Commits and results

## Goal

After a run, the user should not have to commit anything by hand, and the spec should record what was built. The git history then shows the approved tests landing before the code that passes them, and every spec links to exactly the commits it produced.

## Requirements

- R1: Before anything else, the run stops if the project has uncommitted changes other than the spec being run, and names those files.
- R2: The spec file is committed at the start of the run if it isn't already.
- R3: Approved tests are committed on their own, before any building starts.
- R4: When the spec passes, the code is committed. If it fails, nothing more is committed, and the changes are left in place for the user to look at.
- R5: Every commit message names the spec it belongs to.
- R6: After a run, the spec file gets a Result section listing its commits, the files changed, and whether each requirement's tests passed. The Result section itself is committed too.
- R7: The screen and the terminal show the commits that were made.

## Boundaries

- May change: `packages/cli/src/`, `packages/cli/test/`, `packages/vscode/src/`, `packages/vscode/test/`
- Must not change: `DESIGN.md`

## Out of scope

- Pushing to a remote.
- An agent-written Summary section.
- Running the full test suite after a pass.