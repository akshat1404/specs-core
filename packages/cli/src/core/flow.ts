import { readFileSync } from "node:fs";
import { basename, dirname, resolve as resolvePath } from "node:path";
import type { Commit } from "./git.js";
import { loadConfig, runSpec, specIdFromPath, type CommandResult, type RunEvent } from "./loop.js";
import { commitSpec, commitTests, finishRun, requireCleanProject } from "./record.js";
import {
  applyDecisions,
  describeMissing,
  discardTests,
  prepareTests,
  readRequirements,
  snapshotTestFiles,
  type CandidateTest,
  type PreparedTests,
  type Requirement,
  type TestsEvent,
} from "./tests.js";

export interface SpecLocation {
  /** Project root: the folder that holds specs-core/. */
  cwd: string;
  /** Path to the spec file relative to `cwd`, with forward slashes. */
  specPath: string;
}

/** `step` identifies a step. Steps run one at a time, so at most one has started without finishing. */
export type FlowEvent =
  | { type: "step-start"; step: string; label: string }
  | { type: "step-done"; step: string; detail?: string }
  | { type: "step-failed"; step: string }
  | { type: "requirements"; requirements: Requirement[] }
  /** The tests to approve. `notes` says what was left out, and which requirements have no test. */
  | { type: "tests-ready"; tests: CandidateTest[]; notes: string[] }
  | { type: "test-answered"; name: string; approved: boolean }
  | { type: "commit"; commit: Commit }
  /** Always the last event. */
  | { type: "result"; result: FlowResult };

export interface FlowResult {
  status: "passed" | "failed" | "cancelled";
  /** What happened, or why it failed. */
  message: string;
  /** Label of the step that failed. Absent if the loop ran normally but the tests never passed. */
  failedStep?: string;
  /** Output of the command that explains the failure. */
  details?: string;
}

export interface FlowOptions extends SpecLocation {
  /** Ask the user about one test. Called for all tests at once. Resolves to true if approved. */
  review: (test: CandidateTest) => Promise<boolean>;
  onEvent?: (event: FlowEvent) => void;
  /** Stops the flow: at once while it waits for answers, otherwise when the running command has finished. */
  signal?: AbortSignal;
}

/** The end of the flow at its current step, with the output that explains it. */
class StepError extends Error {
  constructor(
    message: string,
    readonly details?: string,
  ) {
    super(message);
  }
}

/** The project a spec file belongs to. Undefined if `path` is not a numbered spec in a specs-core/specs/ folder. */
export function locateSpec(path: string): SpecLocation | undefined {
  const name = basename(path);
  const specsDir = dirname(path);
  const toolDir = dirname(specsDir);
  if (!/^\d+-.*\.md$/.test(name) || basename(specsDir) !== "specs" || basename(toolDir) !== "specs-core") return undefined;
  return { cwd: dirname(toolDir), specPath: `specs-core/specs/${name}` };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function reviewNotes(prepared: PreparedTests): string[] {
  const leftBehind = new Set(prepared.stillPresent.map((t) => t.name));
  const notes = prepared.alreadyPassing.map(
    (t) =>
      `Already passes, so it proves nothing${leftBehind.has(t.name) ? "" : " and was removed"}: ${t.name} (${t.file})`,
  );
  for (const p of prepared.problems) notes.push(`Not offered: ${p.name} (${p.file}): ${p.reason}`);
  if (prepared.missing.length > 0) notes.push(describeMissing(prepared.missing, prepared.requirements));
  return notes;
}

/**
 * Run a spec from start to finish: read it, have its tests written, get each
 * one approved, then build until they pass. The spec, the tests, the code and
 * the result are committed along the way. Everything is reported through events. Errors end the flow with a failed result instead of being thrown.
 */
export async function runFlow(options: FlowOptions): Promise<FlowResult> {
  const { cwd, specPath, review, onEvent = () => {}, signal } = options;
  const record = { cwd, specPath, onCommit: (commit: Commit) => onEvent({ type: "commit", commit }) };
  let current: { step: string; label: string } | undefined;
  /** Test files as they were before the agent wrote tests. Set until the user has answered. */
  let beforeTests: Map<string, string> | undefined;

  const start = (step: string, label: string) => {
    signal?.throwIfAborted();
    current = { step, label };
    onEvent({ type: "step-start", step, label });
  };
  const done = (detail?: string) => {
    const { step } = current!;
    current = undefined;
    onEvent({ type: "step-done", step, ...(detail ? { detail } : {}) });
  };
  const end = (result: FlowResult): FlowResult => {
    onEvent({ type: "result", result });
    return result;
  };

  try {
    start("clean", "Checking for uncommitted changes…");
    await requireCleanProject(record);
    done();

    start("read", "Reading spec…");
    const specId = specIdFromPath(specPath);
    const specText = readFileSync(resolvePath(cwd, specPath), "utf8");
    loadConfig(cwd);
    await commitSpec(record);
    done();

    start("requirements", "Gathering requirements…");
    onEvent({ type: "requirements", requirements: readRequirements(specText) });
    done();

    const prepared = await writeTests();
    const approvedTests = await getApproval(prepared);
    beforeTests = undefined;
    await recordDecisions(prepared, approvedTests);
    return end(await build(specId));
  } catch (error) {
    if (signal?.aborted) {
      // Nobody approved these tests, and leaving them would block the next run.
      let message = "The run was stopped.";
      try {
        if (beforeTests) discardTests(cwd, specIdFromPath(specPath), beforeTests);
      } catch (cause) {
        message += ` Its unapproved tests could not be removed: ${cause instanceof Error ? cause.message : String(cause)}`;
      }
      return end({ status: "cancelled", message });
    }
    const failedStep = current;
    if (failedStep) onEvent({ type: "step-failed", step: failedStep.step });
    return end({
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
      ...(failedStep ? { failedStep: failedStep.label } : {}),
      ...(error instanceof StepError && error.details ? { details: error.details } : {}),
    });
  }

  async function writeTests(): Promise<PreparedTests> {
    start("write-tests", "Writing tests…");
    beforeTests = snapshotTestFiles(cwd);
    let writing = true;
    const prepared = await prepareTests({
      cwd,
      specPath,
      onAgentResult: (agent) => {
        // Later calls only remove tests, and that work is checked by its result.
        if (writing && agent.exitCode !== 0) {
          throw new StepError(`The agent failed (exit code ${agent.exitCode}).`, agent.output);
        }
        writing = false;
      },
      onEvent: (event: TestsEvent) => {
        if (event.type === "check-start") {
          done();
          start("check-tests", "Checking that each test fails before building…");
        } else if (event.type === "remove-start") {
          done();
          start("remove-tests", "Removing tests that cannot be offered…");
        }
      },
    });
    done();
    return prepared;
  }

  async function getApproval(prepared: PreparedTests): Promise<string[]> {
    const tests = prepared.candidates;
    start("review", "Waiting for your approval…");
    onEvent({ type: "tests-ready", tests, notes: reviewNotes(prepared) });
    const answers = Promise.all(
      tests.map(async (test) => {
        const approved = await review(test);
        if (!signal?.aborted) onEvent({ type: "test-answered", name: test.name, approved });
        return approved;
      }),
    );
    const approved = await untilAborted(answers);
    const names = tests.filter((_, i) => approved[i]).map((t) => t.name);
    done(`Approved ${names.length}, rejected ${tests.length - names.length}.`);
    return names;
  }

  async function recordDecisions(prepared: PreparedTests, approvedTests: string[]): Promise<void> {
    const anyRejected = approvedTests.length < prepared.candidates.length;
    start(
      "decisions",
      anyRejected ? "Removing rejected tests and recording your decisions…" : "Recording your decisions…",
    );
    let agentError: string | undefined;
    const result = await applyDecisions({
      cwd,
      prepared,
      approvedTests,
      onAgentResult: (agent) => {
        if (agent.exitCode !== 0) agentError = agent.output;
      },
    });
    // Also when a requirement is left without a test: the spec is run again from here.
    await commitTests({ ...record, prepared, decisions: result });
    const left = [...new Set([...prepared.stillPresent, ...result.stillPresent].map((t) => `${t.name} (${t.file})`))];
    const problems: string[] = [];
    if (left.length > 0) {
      problems.push(`Some tests that were not approved are still in the project. Remove them by hand: ${left.join(", ")}`);
    }
    if (result.missing.length > 0) {
      problems.push(`${describeMissing(result.missing, prepared.requirements)}. Run the spec again to add tests for them.`);
    }
    if (problems.length > 0) throw new StepError(problems.join("\n"), agentError);
    done();
  }

  async function build(specId: string): Promise<FlowResult> {
    start("check-before", "Running the tests before building…");
    let agentFailure: string | undefined;
    let restored: string[] = [];
    let lastAgent: CommandResult | undefined;
    let lastTests: CommandResult | undefined;
    const result = await runSpec({
      cwd,
      specPath,
      onAgentResult: (agent) => (lastAgent = agent),
      onTestResult: (tests) => (lastTests = tests),
      onEvent: (event: RunEvent) => {
        switch (event.type) {
          case "agent-start":
            start(`build-${event.attempt}`, `Building: attempt ${event.attempt}/${event.maxAttempts}…`);
            agentFailure = undefined;
            restored = [];
            break;
          case "agent-done":
            if (event.exitCode !== 0) agentFailure = `The agent failed (exit code ${event.exitCode}).`;
            break;
          case "locks-restored":
            restored = event.files;
            break;
          case "tests-start":
            // Approved tests have been put back by now, so stopping here is safe.
            signal?.throwIfAborted();
            break;
          case "tests-done":
            done(
              [
                agentFailure,
                restored.length > 0 ? `The agent changed approved tests. Put back: ${restored.join(", ")}.` : undefined,
                event.passed ? "Tests pass." : "Tests fail.",
              ]
                .filter((part) => part !== undefined)
                .join(" "),
            );
            break;
        }
      },
    });
    const passed = result.status !== "failed";
    start("record", passed ? "Committing the code and recording the result…" : "Recording the result…");
    await finishRun({ ...record, result });
    done(passed ? undefined : "The changes were left in place, not committed.");
    switch (result.status) {
      case "already-passing":
        return { status: "passed", message: `Spec ${specId} tests already pass. The agent was not called.` };
      case "passed":
        return { status: "passed", message: `Spec ${specId} tests pass after ${plural(result.attempts, "attempt")}.` };
      case "failed": {
        const details = [
          agentFailure ? `${agentFailure}\n${lastAgent?.output.trim()}` : undefined,
          lastTests?.output.trim(),
        ].filter((part) => part);
        return {
          status: "failed",
          message: `Spec ${specId} tests still fail after ${plural(result.attempts, "attempt")}.`,
          ...(details.length > 0 ? { details: details.join("\n\n") } : {}),
        };
      }
    }
  }

  function untilAborted<T>(work: Promise<T>): Promise<T> {
    if (!signal) return work;
    return new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) stop();
      signal.addEventListener("abort", stop, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
    });
  }
}
