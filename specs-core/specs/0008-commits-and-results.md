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

## Result
- Commits: 630b68e, df3fe91, d00b9cc, ef1f1da, 8970110
- Files changed: packages/cli/src/cli/index.ts, packages/cli/src/core/ (flow.ts, git.ts, index.ts, locks.ts, record.ts, tests.ts), packages/cli/test/ (commits.test.ts, commits.cli.test.ts, flow.test.ts, locks.cli.test.ts, locks-file.test.ts, run.cli.test.ts, helpers/), packages/vscode/src/view.ts, packages/vscode/test/extension.test.ts
- R1 ✅  R2 ✅  R3 ✅  R4 ✅  R5 ✅  R6 ✅  R7 ✅
- Full suite: passed (156/156: 141 in packages/cli, 15 in packages/vscode)

## Summary
`core/git.ts` runs git, and `core/record.ts` decides what is committed and writes the Result section. `runFlow`, `specs-core tests` and `specs-core run` all use them, so the screen and the terminal behave the same. Every commit message starts with the spec's file name, such as `0005-sample: add the approved tests`, and that is how a spec's commits are found again for its Result.
Interpretation: R4 says nothing more is committed after a failure, while R6 says the Result is committed. After a failed run the Result is therefore written but left uncommitted, and the next run commits it with the spec.
Behaviour to know: the project must now be a git repository. The commit that adds the Result is shown on screen but not listed in the Result, because it cannot contain its own ID. A run that stops before building gets no Result. After a failed run, the left-over changes must be committed or discarded before the next run (R1). Other files the agent writes with the tests, such as helpers, get their own commit after the tests. Stopping a run before approval takes its unapproved tests away, otherwise they would block the next run. After a failure each test is run on its own to decide its requirement, so a file that breaks the whole test runner marks every requirement as failed.
Workarounds: the fake projects used by tests are now git repositories. Tests of earlier specs were updated for the new behaviour: 0007/R3 and 0002/R6 expect the new steps and lines, one 0007/R7 test checks only the last two steps, and 0007/R7, 0005/R5 and the 0006 setup commit their hand-made changes first. One new test passed before the implementation and was made stricter until it failed. Three edge-case tests (CRLF line endings, a rejected test left behind, a failed clean-up) were written after the implementation, so they were not proven to fail first.
