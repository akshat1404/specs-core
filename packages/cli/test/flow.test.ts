import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { locateSpec, runFlow, type CandidateTest, type FlowEvent } from "../src/core/index.js";
import { commitAll } from "./helpers/git.js";
import { makeFakeFlowProject, T1, T2, type FakeFlowOptions, type FakeFlowProject } from "./helpers/fakeFlowProject.js";

const projects: FakeFlowProject[] = [];

function project(opts: FakeFlowOptions = {}): FakeFlowProject {
  const p = makeFakeFlowProject(opts);
  projects.push(p);
  return p;
}

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

async function flow(p: FakeFlowProject, review: (test: CandidateTest) => Promise<boolean> = async () => true) {
  const events: FlowEvent[] = [];
  const result = await runFlow({ cwd: p.dir, specPath: p.specPath, review, onEvent: (e) => events.push(e) });
  return { events, result };
}

/** Step events as short strings, e.g. "start Reading spec…". */
function stepLog(events: FlowEvent[]): string[] {
  const labels = new Map<string, string>();
  const log: string[] = [];
  for (const e of events) {
    if (e.type === "step-start") {
      labels.set(e.step, e.label);
      log.push(`start ${e.label}`);
    } else if (e.type === "step-done") log.push(`done ${labels.get(e.step)}`);
    else if (e.type === "step-failed") log.push(`failed ${labels.get(e.step)}`);
  }
  return log;
}

describe("runFlow", { timeout: 30_000 }, () => {
  it("0007/R1: locateSpec finds the project of a numbered spec file, and refuses other files", () => {
    const p = project();

    expect(locateSpec(p.specPath)).toEqual({ cwd: p.dir, specPath: "specs-core/specs/0005-sample.md" });
    expect(locateSpec(join(p.dir, "specs-core", "specs", "notes.md"))).toBeUndefined();
    expect(locateSpec(join(p.dir, "specs-core", "specs", "0005-sample.txt"))).toBeUndefined();
    expect(locateSpec(join(p.dir, "docs", "0005-sample.md"))).toBeUndefined();
  });

  it("0007/R2: writes tests, gets approval, then builds", async () => {
    const p = project({ passAfter: 1 });

    const { result } = await flow(p);

    expect(p.agentJobs()).toEqual(["write", "build"]);
    expect(p.lockedTests()).toEqual([T1, T2]);
    expect(result.status).toBe("passed");
  });

  it("0007/R3: reports each step when it starts and when it finishes, one after the other", async () => {
    const { events } = await flow(project({ passAfter: 2, maxAttempts: 5 }));

    const steps = [
      "Checking for uncommitted changes…",
      "Reading spec…",
      "Gathering requirements…",
      "Writing tests…",
      "Checking that each test fails before building…",
      "Waiting for your approval…",
      "Recording your decisions…",
      "Running the tests before building…",
      "Building: attempt 1/5…",
      "Building: attempt 2/5…",
      "Committing the code and recording the result…",
    ];
    expect(stepLog(events)).toEqual(steps.flatMap((s) => [`start ${s}`, `done ${s}`]));
  });

  it("0007/R4: reports the requirements before the agent is called", async () => {
    const { events } = await flow(project({ passAfter: 1 }));

    const index = events.findIndex((e) => e.type === "requirements");
    expect(events[index]).toEqual({
      type: "requirements",
      requirements: [
        { id: "R1", text: "Values can be saved." },
        { id: "R2", text: "Old values expire & <vanish>." },
      ],
    });
    expect(index).toBeLessThan(events.findIndex((e) => e.type === "step-start" && e.label === "Writing tests…"));
  });

  it("0007/R5: does not continue until every test has an answer", async () => {
    const p = project({ passAfter: 1 });
    const answers = new Map<string, (approved: boolean) => void>();
    const events: FlowEvent[] = [];
    const running = runFlow({
      cwd: p.dir,
      specPath: p.specPath,
      onEvent: (e) => events.push(e),
      review: (test) => new Promise((resolve) => answers.set(test.name, resolve)),
    });
    while (answers.size < 2) await new Promise((r) => setTimeout(r, 20));
    const ready = events.find((e) => e.type === "tests-ready");
    expect(ready?.type === "tests-ready" && ready.tests.map((t) => t.name)).toEqual([T1, T2]);

    answers.get(T2)!(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(events.at(-1)).toEqual({ type: "test-answered", name: T2, approved: true });
    expect(p.agentJobs()).toEqual(["write"]);
    expect(p.lockedTests()).toEqual([]);

    answers.get(T1)!(true);
    expect((await running).status).toBe("passed");
  });

  it("0007/R5: a rejected test is removed, and the flow stops if a requirement has no test left", async () => {
    const p = project({ passAfter: 1 });

    const { events, result } = await flow(p, async (test) => test.name === T1);

    expect(p.exists("test/r2.test.ts")).toBe(false);
    expect(p.lockedTests()).toEqual([T1]);
    expect(p.agentJobs()).toEqual(["write", "remove"]);
    expect(result.status).toBe("failed");
    expect(result.message).toContain("Missing tests for: R2 (Old values expire & <vanish>.)");
    expect(stepLog(events).at(-1)).toBe("failed Removing rejected tests and recording your decisions…");
  });

  it("0007/R5: says which tests were not offered because they already pass", async () => {
    const p = project({ passAfter: 1, passing: [T2] });

    const { events } = await flow(p);

    const ready = events.find((e) => e.type === "tests-ready");
    expect(ready).toMatchObject({
      tests: [{ name: T1 }],
      notes: [
        `Already passes, so it proves nothing and was removed: ${T2} (test/r2.test.ts)`,
        "Missing tests for: R2 (Old values expire & <vanish>.)",
      ],
    });
  });

  it("0007/R6: ends with passed and the number of attempts", async () => {
    const { events, result } = await flow(project({ passAfter: 2 }));

    expect(result).toEqual({ status: "passed", message: "Spec 0005 tests pass after 2 attempts." });
    expect(events.at(-1)).toEqual({ type: "result", result });
  });

  it("0007/R6: ends with failed and the last test output when the attempts run out", async () => {
    const { events, result } = await flow(project({ maxAttempts: 2 }));

    expect(result.status).toBe("failed");
    expect(result.message).toBe("Spec 0005 tests still fail after 2 attempts.");
    expect(result.details).toContain("FAIL-MARKER");
    expect(events.at(-1)).toEqual({ type: "result", result });
  });

  it("0007/R7: names the failed step when the spec file cannot be read", async () => {
    const p = project();
    rmSync(p.specPath);

    const { events, result } = await flow(p);

    expect(stepLog(events).slice(-2)).toEqual(["start Reading spec…", "failed Reading spec…"]);
    expect(result).toMatchObject({ status: "failed", failedStep: "Reading spec…" });
    expect(result.message).toContain("0005-sample.md");
  });

  it("0007/R7: names the failed step when the spec has no requirements", async () => {
    const { result } = await flow(project({ specContent: "# Nothing here\n" }));

    expect(result).toMatchObject({ status: "failed", failedStep: "Gathering requirements…" });
    expect(result.message).toContain("no requirements");
  });

  it("0007/R7: stops at writing tests when the agent fails, and shows what it printed", async () => {
    const p = project({ agentErrors: { write: "Please log in first" } });

    const { events, result } = await flow(p);

    expect(result).toMatchObject({ status: "failed", failedStep: "Writing tests…" });
    expect(result.details).toContain("Please log in first");
    expect(stepLog(events).at(-1)).toBe("failed Writing tests…");
  });

  it("0007/R7: names the failed step when approved tests were changed before building", async () => {
    const p = project({ passAfter: 1 });
    writeFileSync(
      join(p.dir, "specs-core", "locks.json"),
      JSON.stringify({ "0001": [{ test: "0001/R1: x", requirements: ["R1"], file: "gone.test.ts", sha256: "0" }] }),
    );
    commitAll(p.dir, "Lock a file that is gone");

    const { result } = await flow(p);

    expect(result).toMatchObject({ status: "failed", failedStep: "Running the tests before building…" });
    expect(result.message).toContain("gone.test.ts");
  });

  it("0007/R7: shows the agent's error when it fails while building", async () => {
    const { events, result } = await flow(project({ maxAttempts: 1, agentErrors: { build: "Usage limit reached" } }));

    expect(result.status).toBe("failed");
    expect(result.details).toContain("Usage limit reached");
    expect(events.find((e) => e.type === "step-done" && e.step === "build-1")).toMatchObject({
      detail: expect.stringContaining("The agent failed (exit code 1)"),
    });
  });

  it("0007/R7: stops instead of waiting for answers when cancelled", async () => {
    const p = project({ passAfter: 1 });
    const abort = new AbortController();

    const result = await runFlow({
      cwd: p.dir,
      specPath: p.specPath,
      signal: abort.signal,
      review: () => {
        abort.abort();
        return new Promise(() => {});
      },
    });

    expect(result.status).toBe("cancelled");
    expect(p.agentJobs()).toEqual(["write"]);
    expect(p.lockedTests()).toEqual([]);
  });
});
