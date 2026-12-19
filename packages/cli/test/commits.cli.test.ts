import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { makeFakeFlowProject, type FakeFlowOptions, type FakeFlowProject } from "./helpers/fakeFlowProject.js";
import { subjects, uncommitted } from "./helpers/git.js";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
const SPEC = "specs-core/specs/0005-sample.md";

const projects: FakeFlowProject[] = [];

function project(opts: FakeFlowOptions = {}): FakeFlowProject {
  const p = makeFakeFlowProject(opts);
  projects.push(p);
  return p;
}

function runCli(p: FakeFlowProject, command: "tests" | "run", input = "", spec = SPEC) {
  const result = spawnSync(process.execPath, [cliPath, command, spec], { cwd: p.dir, encoding: "utf8", input });
  const committed = result.stdout.split(/\r?\n/).filter((l) => l.startsWith("Committed "));
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, committed };
}

const committedLine = (message: string) => expect.stringMatching(new RegExp(`^Committed [0-9a-f]{7,}: 0005-sample: ${message}$`));

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

describe("commits and results (built CLI)", { timeout: 60_000 }, () => {
  it("0008/R1: both commands stop on uncommitted changes, name the files and exit 1", () => {
    const p = project({ passAfter: 1 });
    writeFileSync(join(p.dir, "mine.txt"), "x");

    for (const command of ["tests", "run"] as const) {
      const { code, stderr } = runCli(p, command);
      expect(code).toBe(1);
      expect(stderr).toContain("mine.txt");
    }
    expect(p.agentJobs()).toEqual([]);
  });

  it("0008/R2,R3,R4,R6,R7: tests then run commits every stage, prints each commit and records the result", () => {
    const p = project({ passAfter: 1 });
    writeFileSync(p.specPath, `${readFileSync(p.specPath, "utf8")}\nEdited.\n`);

    const tests = runCli(p, "tests", "y\ny\n");
    expect(tests.code).toBe(0);
    expect(tests.committed).toEqual([committedLine("write the spec"), committedLine("add the approved tests")]);

    const run = runCli(p, "run", "", `./${SPEC}`);
    expect(run.code).toBe(0);
    expect(run.committed).toEqual([committedLine("make the tests pass"), committedLine("record the result")]);

    const ids = [...tests.committed, ...run.committed.slice(0, 1)].map((l) => l.split(/[ :]+/)[1]);
    expect(readFileSync(p.specPath, "utf8")).toContain(`- Commits: ${ids.join(", ")}\n`);
    expect(uncommitted(p.dir)).toEqual([]);
  });

  it("0008/R4,R7: a failed run commits nothing and says the changes were left", () => {
    const p = project({ maxAttempts: 1 });
    runCli(p, "tests", "y\ny\n");

    const { code, stdout, committed } = runCli(p, "run");

    expect(code).toBe(1);
    expect(committed).toEqual([]);
    expect(stdout).toContain("The changes were left in place, not committed.");
    expect(uncommitted(p.dir)).toContain("?? src/impl.txt");
  });

  it("0008/R6: running a finished spec again changes and commits nothing", () => {
    const p = project({ passAfter: 1 });
    runCli(p, "tests", "y\ny\n");
    runCli(p, "run");
    const before = subjects(p.dir);
    expect(before.at(-1)).toBe("0005-sample: record the result");

    const { code, committed } = runCli(p, "run");

    expect(code).toBe(0);
    expect(committed).toEqual([]);
    expect(subjects(p.dir)).toEqual(before);
  });
});
