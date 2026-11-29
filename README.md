# specs-core

## What it is

`specs-core` is a CLI for loop-driven development. Prompting an agent and then reviewing its code doesn't scale: the review becomes the bottleneck, and the agent's own claim that it's "done" can't be trusted. `specs-core` moves the human's effort to the two places where it matters most: writing the spec and approving the tests before the work, and reading a short, verified result after it. Everything in between is run by a loop written in code, not by the agent. The loop calls the agent (Claude Code), runs the tests itself, checks the agent didn't cheat, and decides whether to retry or stop.

See [DESIGN.md](DESIGN.md) for the full design.

## Status

Early development, not usable yet.

## Development

```sh
pnpm install
pnpm build
pnpm test
```

`pnpm typecheck` runs the TypeScript checks across all packages.
