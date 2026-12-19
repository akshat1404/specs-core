import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { makeFakeProject, type FakeProject } from "./helpers/fakeProject.js";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));

const projects: FakeProject[] = [];

function project(opts: Parameters<typeof makeFakeProject>[0] = {}): FakeProject {
  const p = makeFakeProject(opts);
  projects.push(p);
  return p;
}

function runCli(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [cliPath, "run", ...args], { cwd, encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).filter((l) => l.length > 0);
}

beforeAll(() => {
  if (!existsSync(cliPath)) {
    throw new Error(`Built CLI not found at ${cliPath}. Run "pnpm build" first.`);
  }
});

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

describe("specs-core run (built CLI)", { timeout: 30_000 }, () => {
  it("0002/R2: says the tests already pass, does not call the agent, exits 0", () => {
    const p = project({ initiallyPassing: true });

    const { code, stdout } = runCli(p.dir, "specs-core/specs/0002-sample.md");

    expect(code).toBe(0);
    expect(stdout).toContain("Spec 0002: tests already pass. The agent was not called.");
    expect(p.agentCalls()).toBe(0);
  });

  it("0002/R6: prints progress for each attempt and a PASSED line, exits 0", () => {
    const p = project({ passAfter: 2, maxAttempts: 3 });

    const { code, stdout } = runCli(p.dir, "specs-core/specs/0002-sample.md");

    expect(code).toBe(0);
    expect(lines(stdout)).toEqual([
      "Spec 0002: running its tests before calling the agent...",
      "Spec 0002: tests failing.",
      "Attempt 1/3: running the agent...",
      "Attempt 1/3: agent finished (exit code 0). Running the tests...",
      "Attempt 1/3: tests failing.",
      "Attempt 2/3: running the agent...",
      "Attempt 2/3: agent finished (exit code 0). Running the tests...",
      "Attempt 2/3: tests pass.",
      expect.stringMatching(/^Committed [0-9a-f]{7,}: 0002-sample: make the tests pass$/),
      expect.stringMatching(/^Committed [0-9a-f]{7,}: 0002-sample: record the result$/),
      "PASSED: spec 0002 tests pass after 2 attempts.",
    ]);
  });

  it("0002/R6: prints a FAILED line and exits 1 when attempts run out", () => {
    const p = project({ maxAttempts: 2 });

    const { code, stdout } = runCli(p.dir, "specs-core/specs/0002-sample.md");

    expect(code).toBe(1);
    expect(lines(stdout).at(-1)).toBe("FAILED: spec 0002 tests still fail after 2 attempts.");
    expect(p.agentCalls()).toBe(2);
  });

  it("0002/R6: without a spec file, prints usage to stderr and exits 1", () => {
    const p = project();

    const { code, stderr } = runCli(p.dir);

    expect(code).toBe(1);
    expect(stderr).toContain("Usage: specs-core run <spec-file>");
    expect(p.testRuns()).toBe(0);
  });

  it("0002/R6: prints the error and exits 1 when the run cannot start", () => {
    const p = project();
    rmSync(`${p.dir}/specs-core/config.json`);

    const { code, stderr } = runCli(p.dir, "specs-core/specs/0002-sample.md");

    expect(code).toBe(1);
    expect(stderr).toContain("config.json");
  });
});
