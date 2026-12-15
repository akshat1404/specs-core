#!/usr/bin/env node
import { initProject, runSpec, specIdFromPath, type RunEvent } from "../core/index.js";

const USAGE = `Usage: specs-core <command>

Commands:
  init               Set up specs-core in the current project
  run <spec-file>    Run the loop until the spec's tests pass

Options:
  -h, --help         Show this help`;

function runInit(cwd: string): number {
  const result = initProject(cwd);
  if (result.status === "already-initialized") {
    console.log("specs-core/ already exists here. Nothing was changed.");
    return 0;
  }
  for (const path of result.created) {
    console.log(path);
  }
  console.log("specs-core bootstrapped!");
  console.log("Write your first spec in specs-core/specs/, e.g. specs-core/specs/0001-my-feature.md");
  return 0;
}

const RUN_USAGE = "Usage: specs-core run <spec-file>";

function describeEvent(specId: string, event: RunEvent): string {
  const label = event.attempt === 0 ? `Spec ${specId}` : `Attempt ${event.attempt}/${event.maxAttempts}`;
  switch (event.type) {
    case "tests-start":
      return event.attempt === 0 ? `${label}: running its tests before calling the agent...` : "";
    case "tests-done":
      return `${label}: ${event.passed ? "tests pass." : "tests failing."}`;
    case "agent-start":
      return `${label}: running the agent...`;
    case "agent-done":
      return `${label}: agent finished (exit code ${event.exitCode}). Running the tests...`;
  }
}

async function runRun(cwd: string, specPath: string | undefined): Promise<number> {
  if (specPath === undefined) {
    console.error(RUN_USAGE);
    return 1;
  }
  try {
    const specId = specIdFromPath(specPath);
    const result = await runSpec({
      cwd,
      specPath,
      onEvent: (event) => {
        const line = describeEvent(specId, event);
        if (line) console.log(line);
      },
    });
    switch (result.status) {
      case "already-passing":
        console.log(`Spec ${specId}: tests already pass. The agent was not called.`);
        return 0;
      case "passed":
        console.log(`PASSED: spec ${specId} tests pass after ${plural(result.attempts)}.`);
        return 0;
      case "failed":
        console.log(`FAILED: spec ${specId} tests still fail after ${plural(result.attempts)}.`);
        return 1;
    }
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

function plural(attempts: number): string {
  return attempts === 1 ? "1 attempt" : `${attempts} attempts`;
}

async function main(argv: string[]): Promise<number> {
  const command = argv[0];

  switch (command) {
    case undefined:
    case "--help":
    case "-h":
      console.log(USAGE);
      return 0;
    case "init":
      return runInit(process.cwd());
    case "run":
      return runRun(process.cwd(), argv[1]);
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(USAGE);
      return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
