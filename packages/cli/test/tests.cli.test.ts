import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  makeFakeTestsProject,
  testFile,
  type FakeTestsProject,
  type FakeTestsProjectOptions,
} from "./helpers/fakeTestsProject.js";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
const SPEC = "specs-core/specs/0005-cache.md";

const projects: FakeTestsProject[] = [];

function project(opts: FakeTestsProjectOptions = {}): FakeTestsProject {
  const p = makeFakeTestsProject(opts);
  projects.push(p);
  return p;
}

function runCli(cwd: string, input: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [cliPath, "tests", ...args], { cwd, encoding: "utf8", input });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Names of the tests recorded in locks.json for spec 0005. */
function lockedTests(p: FakeTestsProject): string[] {
  return ((p.locks()?.["0005"] ?? []) as { test: string }[]).map((e) => e.test);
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

const T1 = "0005/R1: get returns the value saved under a key";
const T2 = "0005/R2: an entry is gone after its TTL passes";
const T3 = "0005/R3: the oldest entry is evicted when the cache is full";
const T12 = "0005/R1,R2: a saved value can be read until it expires";

describe("specs-core tests (built CLI)", { timeout: 30_000 }, () => {
  it("0003/R1: names the missing requirements and exits 1", () => {
    const p = project({ plan: [{ path: "test/r1.test.ts", content: testFile(T1) }] });

    const { code, stdout } = runCli(p.dir, "y\n", SPEC);

    expect(code).toBe(1);
    expect(stdout).toContain("Missing tests for: R2 (Old values expire.), R3 (The cache has a size limit.)");
  });

  it("0003/R5: shows each test with exactly the requirements it tests, then asks", () => {
    const p = project({
      plan: [
        { path: "test/r12.test.ts", content: testFile(T12) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    const { stdout } = runCli(p.dir, "y\ny\n", SPEC);

    const out = lines(stdout);
    const first = out.indexOf("Test 1/2 · tests R1, R2");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(out.slice(first, first + 5)).toEqual([
      "Test 1/2 · tests R1, R2",
      `  ${T12}`,
      "  R1: Values can be saved.",
      "  R2: Old values expire.",
      "  File: test/r12.test.ts",
    ]);
    expect(out[first + 5]).toMatch(/^Approve\? \[y\/n\]/);
    expect(out.some((l) => l.endsWith("Test 2/2 · tests R3"))).toBe(true);
  });

  it("0003/R6: says which tests already pass, removes them and does not ask about them", () => {
    const p = project({
      plan: [
        { path: "test/r12.test.ts", content: testFile(T12) },
        { path: "test/r2.test.ts", content: testFile(T2) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
      passing: [T2],
    });

    const { stdout } = runCli(p.dir, "y\ny\n", SPEC);

    expect(stdout).toContain(`Already passes, so it proves nothing and was removed: ${T2} (test/r2.test.ts)`);
    expect(stdout).toContain("2 tests to review.");
    expect(stdout).not.toContain(`  ${T2}\n`);
    expect(p.exists("test/r2.test.ts")).toBe(false);
  });

  it("0003/R7: applies each answer, records approvals in locks.json and exits 0 when every requirement is covered", () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r12.test.ts", content: testFile(T12) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    // Order shown is by file: r1, r12, r3.
    const { code, stdout } = runCli(p.dir, "n\ny\ny\n", SPEC);

    expect(code).toBe(0);
    expect(p.exists("test/r1.test.ts")).toBe(false);
    expect(lockedTests(p)).toEqual([T12, T3]);
    expect(stdout).toContain("Approved 2, rejected 1. Approved tests are recorded in specs-core/locks.json.");
    expect(stdout).toContain("Every requirement has an approved test.");
  });

  it("0003/R7: says when a rejection leaves a requirement with no tests, and exits 1", () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    const { code, stdout } = runCli(p.dir, "y\nn\ny\n", SPEC);

    expect(code).toBe(1);
    expect(stdout).toContain("Approved 2, rejected 1.");
    expect(lines(stdout)).toContain("Missing tests for: R2 (Old values expire.)");
  });

  it("0003/R7: asks again on an answer that is not y or n, and treats unanswered tests as rejected", () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
      ],
    });

    const { stdout } = runCli(p.dir, "maybe\ny\n", SPEC);

    expect(stdout).toContain('Please answer "y" or "n".');
    expect(lockedTests(p)).toEqual([T1]);
    expect(p.exists("test/r2.test.ts")).toBe(false);
  });

  it("0003/R7: without a spec file, prints usage to stderr and exits 1", () => {
    const p = project();

    const { code, stderr } = runCli(p.dir, "");

    expect(code).toBe(1);
    expect(stderr).toContain("Usage: specs-core tests <spec-file>");
    expect(p.agentCalls()).toBe(0);
  });

  it("0004/R1: several tests in one file are each shown with that file and decided one by one", () => {
    const p = project({ plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2, T3) }] });

    const { code, stdout } = runCli(p.dir, "y\nn\ny\n", SPEC);

    expect(lines(stdout).filter((l) => l === "  File: test/cache.test.ts")).toHaveLength(3);
    expect(lockedTests(p)).toEqual([T1, T3]);
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1, T3));
    expect(stdout).toContain("Approved 2, rejected 1.");
    expect(code).toBe(1);
  });

  it("0004/R2: names each rejected test still there after the agent's removal, and exits 1", () => {
    const p = project({
      plan: [
        { path: "test/cache.test.ts", content: testFile(T1, T2) },
        { path: "test/limit.test.ts", content: testFile(T3) },
      ],
      laterPlans: { 2: [] },
    });

    const { code, stdout } = runCli(p.dir, "y\nn\ny\n", SPEC);

    expect(lines(stdout)).toContain(`Still there after removal: ${T2} (test/cache.test.ts)`);
    expect(code).toBe(1);
  });

  it("0004/R2: names an already-passing test the agent did not remove", () => {
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2, T3) }],
      passing: [T2],
      laterPlans: { 2: [] },
    });

    const { stdout } = runCli(p.dir, "y\ny\n", SPEC);

    expect(lines(stdout)).toContain(`Still there after removal: ${T2} (test/cache.test.ts)`);
  });

  it("0004/R3: says which files were put back because the agent changed tests it was not asked to remove", () => {
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2, T3) }],
      laterPlans: { 2: [{ path: "test/cache.test.ts", delete: true }] },
    });

    const { code, stdout } = runCli(p.dir, "y\nn\ny\n", SPEC);

    expect(lines(stdout)).toContain(
      "Put back test/cache.test.ts: the agent changed or removed tests it was not asked to remove.",
    );
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1, T2, T3));
    expect(code).toBe(1);
  });
});
