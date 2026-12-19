#!/usr/bin/env node
import { createInterface } from "node:readline";
import {
  applyDecisions,
  commitSpec,
  commitTests,
  describeMissing,
  finishRun,
  initProject,
  prepareTests,
  requireCleanProject,
  runSpec,
  specIdFromPath,
  type CandidateTest,
  type RecordOptions,
  type RemovalResult,
  type Requirement,
  type RunEvent,
} from "../core/index.js";

const USAGE = `Usage: specs-core <command>

Commands:
  init               Set up specs-core in the current project
  tests <spec-file>  Have the agent write the spec's tests, then approve them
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

function recordOptions(cwd: string, specPath: string): RecordOptions {
  return { cwd, specPath, onCommit: ({ id, message }) => console.log(`Committed ${id}: ${message}`) };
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
    case "locks-restored":
      return `${label}: the agent changed approved tests. Put back: ${event.files.join(", ")}`;
  }
}

async function runRun(cwd: string, specPath: string | undefined): Promise<number> {
  if (specPath === undefined) {
    console.error(RUN_USAGE);
    return 1;
  }
  try {
    const specId = specIdFromPath(specPath);
    const record = recordOptions(cwd, specPath);
    await requireCleanProject(record);
    await commitSpec(record);
    const result = await runSpec({
      cwd,
      specPath,
      onEvent: (event) => {
        const line = describeEvent(specId, event);
        if (line) console.log(line);
      },
    });
    await finishRun({ ...record, result });
    if (result.status === "failed") console.log("The changes were left in place, not committed.");
    switch (result.status) {
      case "already-passing":
        console.log(`Spec ${specId}: tests already pass. The agent was not called.`);
        return 0;
      case "passed":
        console.log(`PASSED: spec ${specId} tests pass after ${plural(result.attempts)}.${describeRestored(result.timesRestored)}`);
        return 0;
      case "failed":
        console.log(`FAILED: spec ${specId} tests still fail after ${plural(result.attempts)}.${describeRestored(result.timesRestored)}`);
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

function describeRestored(times: number | undefined): string {
  if (times === undefined) return "";
  return ` Approved test files were put back ${times === 1 ? "1 time" : `${times} times`}.`;
}

const TESTS_USAGE = "Usage: specs-core tests <spec-file>";

/** Reads answers one line at a time from stdin. Returns undefined once stdin ends. */
function lineReader(): { next(): Promise<string | undefined>; close(): void } {
  const rl = createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  return {
    next: async () => {
      const result = await lines.next();
      return result.done ? undefined : result.value;
    },
    close: () => rl.close(),
  };
}

/** Show each test and ask for a decision. Returns the approved test names. Unanswered tests count as rejected. */
async function reviewTests(candidates: CandidateTest[], requirements: Requirement[]): Promise<string[]> {
  const text = new Map(requirements.map((r) => [r.id, r.text]));
  const reader = lineReader();
  const approved: string[] = [];
  try {
    for (const [index, test] of candidates.entries()) {
      console.log("");
      console.log(`Test ${index + 1}/${candidates.length} · tests ${test.requirements.join(", ")}`);
      console.log(`  ${test.name}`);
      for (const id of test.requirements) console.log(`  ${id}: ${text.get(id)}`);
      console.log(`  File: ${test.file}`);
      for (;;) {
        process.stdout.write("Approve? [y/n] ");
        const answer = await reader.next();
        if (answer === undefined) {
          console.log("");
          console.log("No more answers: the remaining tests count as rejected.");
          return approved;
        }
        const normalized = answer.trim().toLowerCase();
        if (normalized === "y" || normalized === "yes") {
          approved.push(test.name);
          break;
        }
        if (normalized === "n" || normalized === "no") break;
        console.log(`Please answer "y" or "n".`);
      }
    }
    return approved;
  } finally {
    reader.close();
  }
}

/** Report what the agent's removal left behind or what specs-core had to put back. */
function printRemoval(removal: RemovalResult): void {
  for (const file of removal.restored) {
    console.log(`Put back ${file}: the agent changed or removed tests it was not asked to remove.`);
  }
  for (const test of removal.stillPresent) {
    console.log(`Still there after removal: ${test.name} (${test.file})`);
  }
}

async function runTests(cwd: string, specPath: string | undefined): Promise<number> {
  if (specPath === undefined) {
    console.error(TESTS_USAGE);
    return 1;
  }
  try {
    const specId = specIdFromPath(specPath);
    const record = recordOptions(cwd, specPath);
    await requireCleanProject(record);
    await commitSpec(record);
    const prepared = await prepareTests({
      cwd,
      specPath,
      onEvent: (event) => {
        switch (event.type) {
          case "agent-start":
            console.log(`Spec ${specId}: asking the agent to write tests...`);
            break;
          case "agent-done":
            console.log(`Agent finished (exit code ${event.exitCode}).`);
            break;
          case "check-start":
            console.log(`Checking that each of ${event.count} tests fails before the feature exists...`);
            break;
          case "remove-start":
            console.log(`Asking the agent to remove ${event.count === 1 ? "1 test" : `${event.count} tests`} that cannot be offered...`);
            break;
        }
      },
    });
    const leftBehind = new Set(prepared.stillPresent.map((t) => t.name));
    for (const test of prepared.alreadyPassing) {
      const action = leftBehind.has(test.name) ? "" : " and was removed";
      console.log(`Already passes, so it proves nothing${action}: ${test.name} (${test.file})`);
    }
    for (const problem of prepared.problems) {
      console.log(`Not offered: ${problem.name} (${problem.file}): ${problem.reason}`);
    }
    printRemoval(prepared);
    if (prepared.missing.length > 0) console.log(describeMissing(prepared.missing, prepared.requirements));

    const count = prepared.candidates.length;
    console.log(count === 1 ? "1 test to review." : `${count} tests to review.`);
    const approvedTests = count > 0 ? await reviewTests(prepared.candidates, prepared.requirements) : [];
    const rejectedCount = count - approvedTests.length;
    if (rejectedCount > 0) {
      console.log("");
      console.log(`Asking the agent to remove ${rejectedCount === 1 ? "1 rejected test" : `${rejectedCount} rejected tests`}...`);
    }
    const result = await applyDecisions({ cwd, prepared, approvedTests });
    printRemoval(result);

    console.log("");
    console.log(
      `Approved ${result.approved.length}, rejected ${result.rejected.length}. Approved tests are recorded in specs-core/locks.json.`,
    );
    await commitTests({ ...record, prepared, decisions: result });
    let exitCode = 0;
    if (result.missing.length > 0) {
      console.log(describeMissing(result.missing, prepared.requirements));
      console.log(`Run "specs-core tests ${specPath}" again to add tests for them.`);
      exitCode = 1;
    } else {
      console.log("Every requirement has an approved test.");
    }
    if (prepared.stillPresent.length > 0 || result.stillPresent.length > 0) {
      console.log("Some tests that were not approved are still in the project. Remove them by hand.");
      exitCode = 1;
    }
    return exitCode;
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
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
    case "tests":
      return runTests(process.cwd(), argv[1]);
    case "run":
      return runRun(process.cwd(), argv[1]);
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(USAGE);
      return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
