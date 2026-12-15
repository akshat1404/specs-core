import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runSpec, type RunEvent } from "../src/core/index.js";
import { makeFakeProject, SPEC_CONTENT, type FakeProject } from "./helpers/fakeProject.js";

const projects: FakeProject[] = [];

function project(opts: Parameters<typeof makeFakeProject>[0] = {}): FakeProject {
  const p = makeFakeProject(opts);
  projects.push(p);
  return p;
}

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

describe("runSpec (core)", { timeout: 30_000 }, () => {
  it("0002/R1: runs the test command filtered by the spec's ID", async () => {
    const p = project({ specName: "0007-other.md", passAfter: 2 });

    await runSpec({ cwd: p.dir, specPath: p.specPath });

    expect(p.testRuns()).toBe(3);
    expect(p.testFilters()).toEqual(["0007/", "0007/", "0007/"]);
  });

  it("0002/R1: rejects a spec file whose name has no numeric ID", async () => {
    const p = project({ specName: "no-number.md" });

    await expect(runSpec({ cwd: p.dir, specPath: p.specPath })).rejects.toThrow(/spec ID/);
    expect(p.testRuns()).toBe(0);
    expect(p.agentCalls()).toBe(0);
  });

  it("0002/R2: reports already-passing and never calls the agent", async () => {
    const p = project({ initiallyPassing: true });

    const result = await runSpec({ cwd: p.dir, specPath: p.specPath });

    expect(result).toEqual({ status: "already-passing", specId: "0002", attempts: 0 });
    expect(p.agentCalls()).toBe(0);
    expect(p.testRuns()).toBe(1);
  });

  it("0002/R3: the first prompt contains the spec and no failure output", async () => {
    const p = project({ passAfter: 1 });

    await runSpec({ cwd: p.dir, specPath: p.specPath });

    const prompt = p.prompt(1);
    expect(prompt).toContain(SPEC_CONTENT.trim());
    expect(prompt).not.toContain("FAIL-MARKER");
  });

  it("0002/R3: each retry prompt contains the spec and the previous attempt's test output", async () => {
    const p = project({ passAfter: 3 });

    await runSpec({ cwd: p.dir, specPath: p.specPath });

    // Test run 1 is the initial check; run 2 follows attempt 1; run 3 follows attempt 2.
    const second = p.prompt(2);
    expect(second).toContain(SPEC_CONTENT.trim());
    expect(second).toContain("FAIL-MARKER test run 2");
    expect(second).not.toContain("FAIL-MARKER test run 1");

    const third = p.prompt(3);
    expect(third).toContain(SPEC_CONTENT.trim());
    expect(third).toContain("FAIL-MARKER test run 3");
    expect(third).not.toContain("FAIL-MARKER test run 2");
  });

  it("0002/R4: stops as soon as the tests pass", async () => {
    const p = project({ passAfter: 2, maxAttempts: 5 });

    const result = await runSpec({ cwd: p.dir, specPath: p.specPath });

    expect(result).toEqual({ status: "passed", specId: "0002", attempts: 2 });
    expect(p.agentCalls()).toBe(2);
    expect(p.testRuns()).toBe(3);
  });

  it("0002/R4: decides from the test result, not the agent's exit code", async () => {
    const p = project({ passAfter: 1 });
    // Agent that makes the tests pass but then exits with an error.
    writeFileSync(
      join(p.dir, "specs-core", "config.json"),
      JSON.stringify({
        testCommand: 'node fake-test.mjs "{filter}"',
        agentCommand: "node fake-agent.mjs && node -e \"process.exit(3)\"",
        maxAttempts: 3,
      }),
    );

    const result = await runSpec({ cwd: p.dir, specPath: p.specPath });

    expect(result).toEqual({ status: "passed", specId: "0002", attempts: 1 });
  });

  it("0002/R5: gives up after maxAttempts from the config", async () => {
    const p = project({ maxAttempts: 4 });

    const result = await runSpec({ cwd: p.dir, specPath: p.specPath });

    expect(result).toEqual({ status: "failed", specId: "0002", attempts: 4 });
    expect(p.agentCalls()).toBe(4);
    expect(p.testRuns()).toBe(5);
  });

  it("0002/R5: fails with a clear error when config.json is missing", async () => {
    const p = project();
    rmSync(join(p.dir, "specs-core", "config.json"));

    await expect(runSpec({ cwd: p.dir, specPath: p.specPath })).rejects.toThrow(/config\.json/);
    expect(p.agentCalls()).toBe(0);
  });

  it("0002/R6: reports progress events in order", async () => {
    const p = project({ passAfter: 2, maxAttempts: 3 });
    const events: RunEvent[] = [];

    await runSpec({ cwd: p.dir, specPath: p.specPath, onEvent: (e) => events.push(e) });

    expect(events).toEqual([
      { type: "tests-start", attempt: 0, maxAttempts: 3 },
      { type: "tests-done", attempt: 0, maxAttempts: 3, passed: false },
      { type: "agent-start", attempt: 1, maxAttempts: 3 },
      { type: "agent-done", attempt: 1, maxAttempts: 3, exitCode: 0 },
      { type: "tests-start", attempt: 1, maxAttempts: 3 },
      { type: "tests-done", attempt: 1, maxAttempts: 3, passed: false },
      { type: "agent-start", attempt: 2, maxAttempts: 3 },
      { type: "agent-done", attempt: 2, maxAttempts: 3, exitCode: 0 },
      { type: "tests-start", attempt: 2, maxAttempts: 3 },
      { type: "tests-done", attempt: 2, maxAttempts: 3, passed: true },
    ]);
  });
});
