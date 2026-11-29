# specs-core

`specs-core` is a CLI for loop-driven development. Read `DESIGN.md` for what it is and why. It is the authority on design decisions. If a task conflicts with it, stop and say so.

## Coding standards

- TypeScript, ESM, Node 20+, `strict` mode.
- `packages/cli/src/core/` holds all logic and never prints, prompts or exits the process. It takes inputs and returns results.
- `packages/cli/src/cli/` is the thin terminal layer: it parses commands, calls `core/`, prints, and sets the exit code.
- Every behaviour gets a test. Tests that touch the file system use a fresh temporary directory and clean it up.
- No new dependencies without asking first.

## Working on a spec

specs-core is built using its own method. Each feature is a numbered spec in `specs-core/specs/`. Until the tool can run its own loop, follow these steps by hand:

1. **Read the spec.** Work only on what its acceptance criteria require. Respect its Boundaries and Out of scope sections.
2. **Write the tests first.** Each acceptance criterion gets at least one test, named with the spec number and criterion ID, for example `0001/AC3: leaves an existing specs-core folder untouched`.
3. **Prove they fail.** Run the new tests before writing any implementation and confirm every one fails. A test that already passes proves nothing, so rewrite it.
4. **Implement** until all the spec's tests pass.
5. **Don't change a test after step 3** to make it pass. If a test itself turns out to be wrong, fix it, and report that in the Summary as a workaround.
6. **Run the full test suite** at the end, to catch anything else that broke.
7. **Append two sections to the end of the spec file:**

   ```md
   ## Result
   - Commits: <ids>
   - Files changed: <paths>
   - AC1 ✅  AC2 ✅  ...   (from the actual test run)
   - Full suite: passed | failed (<which tests>)

   ## Summary
   What changed and why, in a few lines.
   Workarounds: any test fix, mock, skip or special case. Write "none" if none.
   ```

## Reporting back

Keep it short. Report each acceptance criterion as met or not met, with one line of reason if not met. Then list any workaround, and any deviation from the spec with the file names involved. No narration of what you looked at.