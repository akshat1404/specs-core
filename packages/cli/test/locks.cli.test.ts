import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { commitAll } from "./helpers/git.js";
import { makeFakeProject, type FakeProject } from "./helpers/fakeProject.js";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
const A = "test/a.test.ts";
const B = "test/b.test.ts";

const projects: FakeProject[] = [];

function project(opts: Parameters<typeof makeFakeProject>[0] = {}): FakeProject {
  const p = makeFakeProject({ locked: { [A]: "// a\n", [B]: "// b\n" }, ...opts });
  projects.push(p);
  return p;
}

function runCli(p: FakeProject) {
  const args = [cliPath, "run", "specs-core/specs/0002-sample.md"];
  const result = spawnSync(process.execPath, args, { cwd: p.dir, encoding: "utf8" });
  return { code: result.status, lines: result.stdout.split(/\r?\n/).filter((l) => l), stderr: result.stderr };
}

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

describe("locks during a run (built CLI)", { timeout: 30_000 }, () => {
  it("0005/R3,R4: names the files put back and counts it in the PASSED line", () => {
    const p = project({ agentEdits: [{ [A]: "x", [B]: null }], passAfter: 1 });

    const { code, lines } = runCli(p);

    expect(code).toBe(0);
    expect(lines).toContain(`Attempt 1/3: the agent changed approved tests. Put back: ${A}, ${B}`);
    expect(lines.at(-1)).toBe("PASSED: spec 0002 tests pass after 1 attempt. Approved test files were put back 1 time.");
  });

  it("0005/R4: the FAILED line says how many times files were put back, even when it is 0", () => {
    const changed = project({ agentEdits: [{ [A]: "x" }, { [A]: "x" }], maxAttempts: 2 });
    const untouched = project({ maxAttempts: 2 });

    const prefix = "FAILED: spec 0002 tests still fail after 2 attempts. Approved test files were put back";
    expect(runCli(changed).lines.at(-1)).toBe(`${prefix} 2 times.`);
    expect(runCli(untouched).lines.at(-1)).toBe(`${prefix} 0 times.`);
  });

  it("0005/R5: prints the changed file as an error and exits 1", () => {
    const p = project();
    writeFileSync(join(p.dir, A), "// edited by hand\n");
    commitAll(p.dir, "Edit an approved test");

    const { code, stderr } = runCli(p);

    expect(code).toBe(1);
    expect(stderr).toContain("no longer match what was approved");
    expect(stderr).toContain(A);
    expect(stderr).not.toContain(B);
  });
});
