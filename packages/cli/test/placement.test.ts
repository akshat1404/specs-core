import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { applyDecisions, findChangedLocks, prepareTests, type PreparedTests } from "../src/core/index.js";
import {
  makeFakeTestsProject,
  testFile,
  type FakeTestsProject,
  type FakeTestsProjectOptions,
} from "./helpers/fakeTestsProject.js";

const REMOVE_TEMPLATE_PATH = fileURLToPath(new URL("../src/prompts/remove-tests.md", import.meta.url));

const projects: FakeTestsProject[] = [];

function project(opts: FakeTestsProjectOptions = {}): FakeTestsProject {
  const p = makeFakeTestsProject(opts);
  projects.push(p);
  return p;
}

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

const T1 = "0005/R1: get returns the value saved under a key";
const T2 = "0005/R2: an entry is gone after its TTL passes";
const T3 = "0005/R3: the oldest entry is evicted when the cache is full";
const T12 = "0005/R1,R2: a saved value can be read until it expires";
const OLD = "0004/R1: an older approved test";

const UNRELATED = `it("unrelated", () => {\n  expect(1).toBe(1);\n});\n`;

function prepare(p: FakeTestsProject): Promise<PreparedTests> {
  return prepareTests({ cwd: p.dir, specPath: p.specPath });
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("natural test placement (core)", { timeout: 30_000 }, () => {
  it("0004/R1: the prompt asks for tests where the project's conventions put them, several per file, existing files allowed", async () => {
    const p = project();

    await prepare(p);

    const prompt = p.prompt();
    expect(prompt).toContain("Place each test where this project's conventions say it belongs");
    expect(prompt).toContain("A file may hold several tests, and you may add tests to an existing test file.");
    expect(prompt).toContain("Do not change or remove any test that is already there.");
    expect(prompt).not.toContain("Put each test in its own new file");
    expect(prompt).not.toContain("Do not edit existing files.");
  });

  it("0004/R1: several tests in one new file are all offered, and the file is kept", async () => {
    const content = testFile(T1, T2, T3);
    const p = project({ plan: [{ path: "test/cache.test.ts", content }] });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => [t.name, t.file])).toEqual([
      [T1, "test/cache.test.ts"],
      [T2, "test/cache.test.ts"],
      [T3, "test/cache.test.ts"],
    ]);
    expect(prepared.problems).toEqual([]);
    expect(prepared.missing).toEqual([]);
    expect(p.read("test/cache.test.ts")).toBe(content);
  });

  it("0004/R1: tests added to an existing test file beside its existing tests are offered, and the file is kept", async () => {
    const before = `import { expect, it } from "vitest";\n` + UNRELATED;
    const after = before + testFile(T1, T2).replace(`import { it } from "vitest";\n`, "");
    const p = project({
      existing: [{ path: "src/cache.test.ts", content: before }],
      plan: [{ path: "src/cache.test.ts", content: after }],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => [t.name, t.file])).toEqual([
      [T1, "src/cache.test.ts"],
      [T2, "src/cache.test.ts"],
    ]);
    expect(prepared.problems).toEqual([]);
    expect(p.read("src/cache.test.ts")).toBe(after);
  });

  it("0004/R1: a test added to a file that holds approved tests of an earlier spec is offered; the approved one is not", async () => {
    const before = testFile(OLD);
    const after = testFile(OLD, T1);
    const p = project({
      existing: [{ path: "test/cache.test.ts", content: before }],
      locks: {
        "0004": [{ test: OLD, requirements: ["R1"], file: "test/cache.test.ts", sha256: sha256(before) }],
      },
      plan: [{ path: "test/cache.test.ts", content: after }],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
  });

  it("0004/R1: tests of this spec approved earlier are not offered again and still cover their requirements", async () => {
    const before = testFile(T2);
    const p = project({
      existing: [{ path: "test/cache.test.ts", content: before }],
      locks: {
        "0005": [{ test: T2, requirements: ["R2"], file: "test/cache.test.ts", sha256: sha256(before) }],
      },
      plan: [{ path: "test/cache.test.ts", content: testFile(T2, T1, T3) }],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => t.name)).toEqual([T1, T3]);
    expect(prepared.missing).toEqual([]);
  });

  it("0004/R2: rejected tests are removed by the agent, asked once with a prompt from src/prompts/remove-tests.md naming them", async () => {
    const p = project({ plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2, T3) }] });
    const prepared = await prepare(p);
    expect(p.agentCalls()).toBe(1);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(p.agentCalls()).toBe(2);
    const prompt = p.prompt(2);
    const template = readFileSync(REMOVE_TEMPLATE_PATH, "utf8");
    for (const line of template.split(/\r?\n/)) {
      if (line.trim() === "" || line.includes("{{")) continue;
      expect(prompt).toContain(line);
    }
    expect(prompt).toContain(T2);
    expect(prompt).toContain(T3);
    expect(prompt).toContain("test/cache.test.ts");
    expect(prompt).not.toContain(T1);
    expect(result.rejected.map((t) => t.name)).toEqual([T2, T3]);
    expect(result.stillPresent).toEqual([]);
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1));
  });

  it("0004/R2: when nothing is rejected the agent is not asked to remove anything", async () => {
    const p = project({ plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2, T3) }] });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1, T2, T3] });

    expect(p.agentCalls()).toBe(1);
    expect(result.rejected).toEqual([]);
    expect(result.stillPresent).toEqual([]);
  });

  it("0004/R2: a rejected test the agent left in place is reported as still there, and specs-core does not delete it itself", async () => {
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2, T3) }],
      // The agent removes T3 but forgets T2.
      laterPlans: { 2: [{ path: "test/cache.test.ts", content: testFile(T1, T2) }] },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.stillPresent).toEqual([
      { name: T2, description: "an entry is gone after its TTL passes", requirements: ["R2"], file: "test/cache.test.ts" },
    ]);
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1, T2));
  });

  it("0004/R2: when the agent removes nothing, every rejected test is reported and its file still exists", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r23.test.ts", content: testFile(T2, T3) },
      ],
      laterPlans: { 2: [] },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [] });

    expect(result.stillPresent.map((t) => t.name)).toEqual([T1, T2, T3]);
    expect(p.exists("test/r1.test.ts")).toBe(true);
    expect(p.exists("test/r23.test.ts")).toBe(true);
  });

  it("0004/R2: a rejected test counts as removed once its name matches no test, even if it moved to another file", async () => {
    const p = project({
      plan: [
        { path: "test/cache.test.ts", content: testFile(T1, T2) },
        { path: "test/limit.test.ts", content: testFile(T3) },
      ],
      // The agent removes T3, but "removes" T2 by moving it into limit.test.ts.
      laterPlans: {
        2: [
          { path: "test/cache.test.ts", content: testFile(T1) },
          { path: "test/limit.test.ts", content: testFile(T2) },
        ],
      },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.stillPresent.map((t) => [t.name, t.file])).toEqual([[T2, "test/limit.test.ts"]]);
  });

  it("0004/R2,R3: a test that already passes is removed by the agent from its shared file; the other test stays", async () => {
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2) }],
      passing: [T2],
    });

    const prepared = await prepare(p);

    expect(p.agentCalls()).toBe(2);
    expect(p.prompt(2)).toContain(T2);
    expect(prepared.alreadyPassing.map((t) => t.name)).toEqual([T2]);
    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
    expect(prepared.stillPresent).toEqual([]);
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1));
  });

  it("0004/R2,R3: a test naming a requirement the spec lacks is removed by the agent from its shared file; the other test stays", async () => {
    const R9 = "0005/R9: something invented";
    const p = project({ plan: [{ path: "test/cache.test.ts", content: testFile(T1, R9) }] });

    const prepared = await prepare(p);

    expect(prepared.problems).toEqual([{ name: R9, file: "test/cache.test.ts", reason: expect.stringContaining("R9") }]);
    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
    expect(prepared.stillPresent).toEqual([]);
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1));
  });

  it("0004/R2: an already-passing test the agent fails to remove is reported as still there", async () => {
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: testFile(T1, T2) }],
      passing: [T2],
      laterPlans: { 2: [] },
    });

    const prepared = await prepare(p);

    expect(prepared.stillPresent.map((t) => t.name)).toEqual([T2]);
    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
  });

  it("0004/R3: well-behaved removal leaves every other test, approved or pre-existing, byte for byte as it was", async () => {
    const existing = `import { expect, it } from "vitest";\n` + UNRELATED;
    const p = project({
      existing: [{ path: "test/app.test.ts", content: existing }],
      plan: [
        { path: "test/app.test.ts", content: existing + testFile(T2).replace(`import { it } from "vitest";\n`, "") },
        { path: "test/cache.test.ts", content: testFile(T1, T3) },
      ],
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.restored).toEqual([]);
    expect(result.stillPresent).toEqual([]);
    expect(p.read("test/app.test.ts")).toBe(existing);
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1));
  });

  it("0004/R3: if the agent also changes another test in the same file, that file is put back and the rejected test reported", async () => {
    const original = testFile(T1, T2);
    const tampered = testFile(T1).replace(`throw new Error("not implemented");`, `return;`);
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: original }],
      laterPlans: { 2: [{ path: "test/cache.test.ts", content: tampered }] },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.restored).toEqual(["test/cache.test.ts"]);
    expect(p.read("test/cache.test.ts")).toBe(original);
    expect(result.stillPresent.map((t) => t.name)).toEqual([T2]);
  });

  it("0004/R3: if the agent deletes a whole file that holds another test too, the file is put back", async () => {
    const original = testFile(T1, T2);
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: original }],
      laterPlans: { 2: [{ path: "test/cache.test.ts", delete: true }] },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.restored).toEqual(["test/cache.test.ts"]);
    expect(p.read("test/cache.test.ts")).toBe(original);
    expect(result.stillPresent.map((t) => t.name)).toEqual([T2]);
  });

  it("0004/R3: a file holding only rejected tests may be deleted by the agent", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
      ],
      laterPlans: { 2: [{ path: "test/r2.test.ts", delete: true }] },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.restored).toEqual([]);
    expect(result.stillPresent).toEqual([]);
    expect(p.exists("test/r2.test.ts")).toBe(false);
  });

  it("0004/R3: changes to test files that hold no rejected test are undone: edited, deleted and new files", async () => {
    const existing = `import { expect, it } from "vitest";\n` + UNRELATED;
    const p = project({
      existing: [
        { path: "test/app.test.ts", content: existing },
        { path: "test/other.test.ts", content: existing },
      ],
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
      ],
      laterPlans: {
        2: [
          { path: "test/r2.test.ts", delete: true },
          { path: "test/app.test.ts", content: existing.replace("toBe(1)", "toBe(2)") },
          { path: "test/other.test.ts", delete: true },
          { path: "test/extra.test.ts", content: testFile("brand new test") },
        ],
      },
    });
    const prepared = await prepare(p);

    const result = await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    expect(result.restored).toEqual(["test/app.test.ts", "test/extra.test.ts", "test/other.test.ts"]);
    expect(p.read("test/app.test.ts")).toBe(existing);
    expect(p.read("test/other.test.ts")).toBe(existing);
    expect(p.exists("test/extra.test.ts")).toBe(false);
    expect(p.exists("test/r2.test.ts")).toBe(false);
    expect(result.stillPresent).toEqual([]);
  });

  it("0004/R3: removing an already-passing test never changes another test in its file", async () => {
    const original = testFile(T1, T2);
    const p = project({
      plan: [{ path: "test/cache.test.ts", content: original }],
      passing: [T2],
      laterPlans: { 2: [{ path: "test/cache.test.ts", content: `import { it } from "vitest";\n` }] },
    });

    const prepared = await prepare(p);

    expect(prepared.restored).toEqual(["test/cache.test.ts"]);
    expect(p.read("test/cache.test.ts")).toBe(original);
    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
    expect(prepared.stillPresent.map((t) => t.name)).toEqual([T2]);
  });

  it("0004/R4: locks.json records each approved test, grouped by spec, with the fingerprint of the file that holds it", async () => {
    const p = project({
      plan: [
        { path: "test/cache.test.ts", content: testFile(T1, T2, T12) },
        { path: "test/limit.test.ts", content: testFile(T3) },
      ],
    });
    const prepared = await prepare(p);

    await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1, T12, T3] });

    const cacheHash = sha256(testFile(T1, T12));
    expect(p.read("test/cache.test.ts")).toBe(testFile(T1, T12));
    expect(p.locks()).toEqual({
      "0005": [
        { test: T1, requirements: ["R1"], file: "test/cache.test.ts", sha256: cacheHash },
        { test: T12, requirements: ["R1", "R2"], file: "test/cache.test.ts", sha256: cacheHash },
        { test: T3, requirements: ["R3"], file: "test/limit.test.ts", sha256: sha256(testFile(T3)) },
      ],
    });
  });

  it("0004/R4: any later change to a file holding approved tests is noticed, even outside the tests", async () => {
    const p = project({
      plan: [
        { path: "test/cache.test.ts", content: testFile(T1, T2) },
        { path: "test/limit.test.ts", content: testFile(T3) },
      ],
    });
    const prepared = await prepare(p);
    await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1, T2, T3] });
    expect(findChangedLocks(p.dir)).toEqual([]);

    appendFileSync(join(p.dir, "test/cache.test.ts"), "// a comment\n");
    expect(findChangedLocks(p.dir)).toEqual(["test/cache.test.ts"]);

    rmSync(join(p.dir, "test/limit.test.ts"));
    expect(findChangedLocks(p.dir)).toEqual(["test/cache.test.ts", "test/limit.test.ts"]);
  });

  it("0004/R4: an earlier spec's locks on a file that gained approved tests take the new fingerprint; other locks are kept", async () => {
    const before = testFile(OLD);
    const otherLock = { test: "0004/R2: elsewhere", requirements: ["R2"], file: "test/other.test.ts", sha256: "abc" };
    const p = project({
      existing: [{ path: "test/cache.test.ts", content: before }],
      locks: {
        "0004": [{ test: OLD, requirements: ["R1"], file: "test/cache.test.ts", sha256: sha256(before) }, otherLock],
      },
      plan: [{ path: "test/cache.test.ts", content: testFile(OLD, T1, T2) }],
    });
    const prepared = await prepare(p);

    await applyDecisions({ cwd: p.dir, prepared, approvedTests: [T1] });

    const newHash = sha256(testFile(OLD, T1));
    expect(p.read("test/cache.test.ts")).toBe(testFile(OLD, T1));
    expect(p.locks()).toEqual({
      "0004": [{ test: OLD, requirements: ["R1"], file: "test/cache.test.ts", sha256: newHash }, otherLock],
      "0005": [{ test: T1, requirements: ["R1"], file: "test/cache.test.ts", sha256: newHash }],
    });
  });
});
