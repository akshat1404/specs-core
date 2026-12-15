# specs-core

`specs-core` is a CLI for loop-driven development. Read `DESIGN.md` for what it is and why. It is the authority on design decisions. If a task conflicts with it, stop and say so.

## Coding standards

- TypeScript, ESM, Node 20+, `strict` mode.
- `packages/cli/src/core/` holds all logic and never prints, prompts or exits the process. It takes inputs and returns results.
- `packages/cli/src/cli/` is the thin terminal layer: it parses commands, calls `core/`, prints, and sets the exit code.
- Every behaviour gets a test. Tests that touch the file system use a fresh temporary directory and clean it up.
- Tests never call the real Claude Code, the network, or anything that needs a login. Any external command the tool runs (the agent, the test runner) must be configurable, so tests can swap in a small fake script with predictable behaviour.
- No new dependencies without asking first.

## Working on a spec

specs-core is built using its own method. Each feature is a numbered spec in `specs-core/specs/`. Until the tool can run its own loop, follow these steps by hand:

1. **Read the spec.** Work only on what its requirements ask for. Respect its Boundaries and Out of scope sections.
2. **Write the tests first.** Each requirement gets at least one test, named with the spec number and requirement ID, for example `0002/R3: stops after the attempt limit`. Requirements are written as plain-language intent, so turn each into concrete, checkable behaviour. If a requirement is too vague to test, stop and ask instead of guessing. Older specs may use AC IDs instead of R IDs; treat them the same way.
3. **Prove they fail.** Run the new tests before writing any implementation and confirm every one fails. A test that already passes proves nothing, so rewrite it.
4. **Implement** until all the spec's tests pass.
5. **Don't change a test after step 3** to make it pass. If a test itself turns out to be wrong, fix it, and report that in the Summary as a workaround.
6. **Run the full test suite** at the end, to catch anything else that broke.
7. **Append two sections to the end of the spec file:**

   ```md
   ## Result
   - Commits: <ids>
   - Files changed: <paths>
   - R1 ✅  R2 ✅  ...   (from the actual test run)
   - Full suite: passed | failed (<which tests>)

   ## Summary
   What changed and why, in a few lines.
   Workarounds: any test fix, mock, skip or special case. Write "none" if none.
   ```

## Reporting back

Keep it short. Report each requirement as met or not met, listing the concrete behaviours you tested for it,, with one line of reason if not met. Then list any workaround, and any deviation from the spec with the file names involved. No narration of what you looked at.