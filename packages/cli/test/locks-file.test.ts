import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runSpec, type RunEvent } from "../src/core/index.js";
import { commitAll } from "./helpers/git.js";
import { makeFakeProject, type FakeProject } from "./helpers/fakeProject.js";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));
const LOCKS = "specs-core/locks.json";
const A = "test/a.test.ts";
const A_TEXT = "// approved a\n";

const projects: FakeProject[] = [];

/** A project with one approved test file, whose fake test runner also records locks.json. */
function project(opts: Parameters<typeof makeFakeProject>[0] = {}): FakeProject {
  const p = makeFakeProject({ locked: { [A]: A_TEXT }, ...opts });
  projects.push(p);
  writeFileSync(join(p.dir, "watch.json"), JSON.stringify([LOCKS, A]));
  commitAll(p.dir, "Watch locks.json");
  return p;
}

const readLocksFile = (p: FakeProject) => readFileSync(join(p.dir, LOCKS));

async function run(p: FakeProject) {
  const events: RunEvent[] = [];
  const result = await runSpec({ cwd: p.dir, specPath: p.specPath, onEvent: (e) => events.push(e) });
  return { result, restored: events.filter((e) => e.type === "locks-restored") };
}

/** The deny rule for locks.json: an absolute path, starting with two slashes. */
function locksDenyRule(p: FakeProject): string {
  const root = p.dir.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
  return `Edit(/${root}/${LOCKS})`;
}

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

describe("protecting locks.json during a run", { timeout: 30_000 }, () => {
  it("0006/R1: every agent call gets a deny rule for locks.json", async () => {
    const p = project({ maxAttempts: 2 });

    await run(p);

    for (const call of [1, 2]) {
      expect(p.agentInvocation(call).settings?.permissions?.deny).toContain(locksDenyRule(p));
    }
  });

  it("0006/R1,R2: locks.json is protected even when it lists no tests", async () => {
    const p = project({
      locked: undefined,
      files: { [LOCKS]: "{}\n" },
      agentEdits: [{ [LOCKS]: '{"0002":[]}' }],
      maxAttempts: 1,
    });

    await run(p);

    expect(p.agentInvocation(1).settings?.permissions?.deny).toEqual([locksDenyRule(p)]);
    expect(readLocksFile(p).toString()).toBe("{}\n");
  });

  it("0006/R2: an edited locks.json is put back byte for byte before the tests run, and reported", async () => {
    const p = project({ agentEdits: [{ [LOCKS]: "{}" }], passAfter: 1 });
    // Formatting that specs-core itself would not write.
    const original = Buffer.from(readLocksFile(p).toString().replaceAll("\n", "\r\n") + "\r\n\r\n");
    writeFileSync(join(p.dir, LOCKS), original);

    const { result, restored } = await run(p);

    expect(p.seenByTests(2, LOCKS)?.equals(original)).toBe(true);
    expect(readLocksFile(p).equals(original)).toBe(true);
    expect(restored).toEqual([{ type: "locks-restored", attempt: 1, maxAttempts: 3, files: [LOCKS] }]);
    expect(result).toMatchObject({ status: "passed", attempts: 1, timesRestored: 1 });
  });

  it("0006/R2: a deleted locks.json is put back before the tests run", async () => {
    const p = project({ agentEdits: [{ [LOCKS]: null }], passAfter: 1 });
    const original = readLocksFile(p);

    const { restored } = await run(p);

    expect(p.seenByTests(2, LOCKS)?.equals(original)).toBe(true);
    expect(restored).toHaveLength(1);
  });

  it("0006/R2: every attempt is checked, and the count goes up once per attempt", async () => {
    const p = project({
      agentEdits: [{ [LOCKS]: "{}", [A]: "// weakened\n" }, {}, { [LOCKS]: null }],
      maxAttempts: 3,
    });
    const original = readLocksFile(p);

    const { result, restored } = await run(p);

    expect(restored.map((e) => [e.attempt, e.files])).toEqual([
      [1, [LOCKS, A]],
      [3, [LOCKS]],
    ]);
    expect(result.timesRestored).toBe(2);
    expect(readLocksFile(p).equals(original)).toBe(true);
  });

  it("0006/R2: the next prompt, and only that one, says the change to locks.json was undone", async () => {
    const p = project({ agentEdits: [{ [LOCKS]: "{}" }], maxAttempts: 3 });

    await run(p);

    expect(p.prompt(1)).not.toContain(LOCKS);
    expect(p.prompt(2)).toMatch(/undone/i);
    expect(p.prompt(2)).toContain(`- ${LOCKS}`);
    expect(p.prompt(3)).not.toContain(LOCKS);
  });

  it("0006/R2: the built CLI names locks.json and counts it in the final line", () => {
    const p = project({ agentEdits: [{ [LOCKS]: "{}" }], passAfter: 1 });

    const args = [cliPath, "run", "specs-core/specs/0002-sample.md"];
    const { status, stdout } = spawnSync(process.execPath, args, { cwd: p.dir, encoding: "utf8" });

    expect(status).toBe(0);
    expect(stdout).toMatch(/^Attempt 1\/3: .*Put back: specs-core\/locks\.json$/m);
    expect(stdout).toContain("put back 1 time.");
  });
});
