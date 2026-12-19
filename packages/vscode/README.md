# specs-core for VS Code

Adds a "Run spec" button to the top of every spec file in `specs-core/specs/`. Clicking it opens a screen beside the spec that shows each step: reading the spec, writing its tests, your approval of each test, and building until the tests pass.

## Install it locally

The extension is not on the Marketplace. It runs from this folder, so keep the folder where it is.

1. In the root of this repo, run `pnpm install` and `pnpm build`.
2. In VS Code, open the Command Palette and run "Developer: Install Extension from Location...".
3. Choose the `packages/vscode` folder, then reload the window if VS Code asks.

After changing the code, run `pnpm build` again and reload the window.

## Good to know

- The project must be set up with `specs-core init`, and Claude Code must be installed and logged in.
- Only one spec runs at a time in each project.
- Closing the screen stops the run. If a command such as Claude Code is running, it finishes first, and nothing new starts after it.
- A rejected test can leave a requirement without any test. The run then stops, and running the spec again writes new tests for it.
