import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { applyDecisions, prepareTests, type PreparedTests } from "../src/core/index.js";
import {
  makeFakeTestsProject,
  testFile,
  TESTS_SPEC_CONTENT,
  type FakeTestsProject,
  type FakeTestsProjectOptions,
} from "./helpers/fakeTestsProject.js";

const TEMPLATE_PATH = fileURLToPath(new URL("../src/prompts/write-tests.md", import.meta.url));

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

function prepare(p: FakeTestsProject): Promise<PreparedTests> {
  return prepareTests({ cwd: p.dir, specPath: p.specPath });
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("prepareTests / applyDecisions (core)", { timeout: 30_000 }, () => {
  it("0003/R1: reports the requirements that have no test as missing", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.missing).toEqual(["R2"]);
  });

  it("0003/R1: reports nothing missing when every requirement has a test", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.missing).toEqual([]);
  });

  it("0003/R1: a requirement already covered by an approved test in locks.json is not missing", async () => {
    const p = project({
      existing: [{ path: "test/old-r2.test.ts", content: testFile(T2) }],
      locks: {
        "test/old-r2.test.ts": { spec: "0005", test: T2, requirements: ["R2"], sha256: sha256(testFile(T2)) },
      },
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.missing).toEqual([]);
    expect(prepared.candidates.map((t) => t.name)).toEqual([T1, T3]);
  });

  it("0003/R1: refuses a spec with no requirements and does not call the agent", async () => {
    const p = project({ specContent: "# Empty\n\n## Goal\n\nNothing.\n" });

    await expect(prepare(p)).rejects.toThrow(/requirements/i);
    expect(p.agentCalls()).toBe(0);
  });

  it("0003/R2: the prompt carries the full spec and the project's CLAUDE.md", async () => {
    const p = project({ claudeMd: "# Rules\n\nCLAUDE-MD-MARKER: use tabs.\n" });

    await prepare(p);

    const prompt = p.prompt();
    expect(prompt).toContain(TESTS_SPEC_CONTENT.trim());
    expect(prompt).toContain("CLAUDE-MD-MARKER: use tabs.");
  });

  it("0003/R2: without a CLAUDE.md the prompt says there is none", async () => {
    const p = project();

    await prepare(p);

    expect(p.prompt()).toContain("(This project has no CLAUDE.md.)");
  });

  it("0003/R2: the prompt says existing code is only for fitting tests in, never for deciding behaviour", async () => {
    const p = project();

    await prepare(p);

    expect(p.prompt()).toContain(
      "Use the existing code only to fit the tests into the project: file locations, imports and names. " +
        "Never use it to decide what the correct behaviour is.",
    );
  });

  it("0003/R2: the prompt is rendered from src/prompts/write-tests.md and forbids implementing the feature", async () => {
    const p = project();

    await prepare(p);

    const template = readFileSync(TEMPLATE_PATH, "utf8");
    const prompt = p.prompt();
    for (const line of template.split(/\r?\n/)) {
      if (line.trim() === "" || line.includes("{{")) continue;
      expect(prompt).toContain(line);
    }
    expect(template).toContain("Do not implement the feature.");
  });

  it("0003/R3: the prompt asks for one concrete, checkable behaviour per test, readable by a human", async () => {
    const p = project();

    await prepare(p);

    const prompt = p.prompt();
    expect(prompt).toContain("Each test checks one concrete, checkable behaviour");
    expect(prompt).toContain("short plain-English description that a person can read without the code");
  });

  it("0003/R4: the prompt asks for tests that combine requirements, named with every requirement ID", async () => {
    const p = project();

    await prepare(p);

    const prompt = p.prompt();
    expect(prompt).toContain("Also write tests that exercise requirements together");
    expect(prompt).toContain("0005/R1,R2: ");
  });

  it("0003/R4: a test that names several requirements covers each of them", async () => {
    const p = project({
      plan: [
        { path: "test/r12.test.ts", content: testFile(T12) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.find((t) => t.name === T12)?.requirements).toEqual(["R1", "R2"]);
    expect(prepared.missing).toEqual([]);
  });

  it("0003/R5: each test comes back with its description, exact requirement IDs and file", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/deep/r12.test.ts", content: testFile(T12) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.requirements).toEqual([
      { id: "R1", text: "Values can be saved." },
      { id: "R2", text: "Old values expire." },
      { id: "R3", text: "The cache has a size limit." },
    ]);
    expect(prepared.candidates).toEqual([
      { name: T12, description: "a saved value can be read until it expires", requirements: ["R1", "R2"], file: "test/deep/r12.test.ts" },
      { name: T1, description: "get returns the value saved under a key", requirements: ["R1"], file: "test/r1.test.ts" },
    ]);
  });

  it("0003/R5: a test naming a requirement the spec does not have is not shown and its file is removed", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r9.test.ts", content: testFile("0005/R9: something invented") },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
    expect(p.exists("test/r9.test.ts")).toBe(false);
    expect(prepared.problems).toEqual([
      { file: "test/r9.test.ts", reason: expect.stringContaining("R9"), removed: true },
    ]);
  });

  it("0003/R5: a new file holding more than one test of the spec is not shown and is removed", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/two.test.ts", content: testFile(T2, T3) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
    expect(p.exists("test/two.test.ts")).toBe(false);
    expect(prepared.problems).toEqual([
      { file: "test/two.test.ts", reason: expect.stringContaining("one test"), removed: true },
    ]);
  });

  it("0003/R6: a test that already passes is not shown, is removed and is reported", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
      ],
      passing: [T2],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => t.name)).toEqual([T1]);
    expect(prepared.alreadyPassing).toEqual([
      { name: T2, description: "an entry is gone after its TTL passes", requirements: ["R2"], file: "test/r2.test.ts" },
    ]);
    expect(p.exists("test/r2.test.ts")).toBe(false);
    expect(p.exists("test/r1.test.ts")).toBe(true);
  });

  it("0003/R6: each test is run on its own, filtered by its full name", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r12.test.ts", content: testFile(T12) },
      ],
    });

    await prepare(p);

    const unescaped = p.testFilters().map((f) => f.replace(/\\(.)/g, "$1"));
    expect(unescaped.sort()).toEqual([T1, T12].sort());
  });

  it("0003/R6: a requirement whose only test already passes is reported missing", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
      passing: [T3],
    });

    const prepared = await prepare(p);

    expect(prepared.missing).toEqual(["R3"]);
  });

  it("0003/R7: approved tests stay and are recorded in locks.json with their file's fingerprint", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r12.test.ts", content: testFile(T12) },
      ],
    });
    const prepared = await prepare(p);

    const result = applyDecisions({ cwd: p.dir, prepared, approvedFiles: ["test/r1.test.ts", "test/r12.test.ts"] });

    expect(result.approved.map((t) => t.name).sort()).toEqual([T1, T12].sort());
    expect(result.rejected).toEqual([]);
    expect(p.exists("test/r1.test.ts")).toBe(true);
    expect(p.locks()).toEqual({
      "test/r1.test.ts": { spec: "0005", test: T1, requirements: ["R1"], sha256: sha256(testFile(T1)) },
      "test/r12.test.ts": { spec: "0005", test: T12, requirements: ["R1", "R2"], sha256: sha256(testFile(T12)) },
    });
  });

  it("0003/R7: rejected tests are removed and not recorded", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r2.test.ts", content: testFile(T2) },
      ],
    });
    const prepared = await prepare(p);

    const result = applyDecisions({ cwd: p.dir, prepared, approvedFiles: ["test/r1.test.ts"] });

    expect(result.rejected.map((t) => t.name)).toEqual([T2]);
    expect(p.exists("test/r2.test.ts")).toBe(false);
    expect(Object.keys(p.locks() ?? {})).toEqual(["test/r1.test.ts"]);
  });

  it("0003/R7: a rejection that leaves a requirement with no tests is reported", async () => {
    const p = project({
      plan: [
        { path: "test/r1.test.ts", content: testFile(T1) },
        { path: "test/r12.test.ts", content: testFile(T12) },
        { path: "test/r2.test.ts", content: testFile(T2) },
        { path: "test/r3.test.ts", content: testFile(T3) },
      ],
    });
    const prepared = await prepare(p);
    expect(prepared.missing).toEqual([]);

    const result = applyDecisions({
      cwd: p.dir,
      prepared,
      approvedFiles: ["test/r1.test.ts", "test/r3.test.ts"],
    });

    expect(result.missing).toEqual(["R2"]);
  });

  it("0003/R7: earlier entries in locks.json are kept", async () => {
    const oldLock = { spec: "0004", test: "0004/R1: older", requirements: ["R1"], sha256: "abc" };
    const p = project({
      locks: { "test/older.test.ts": oldLock },
      plan: [{ path: "test/r1.test.ts", content: testFile(T1) }],
    });
    const prepared = await prepare(p);

    applyDecisions({ cwd: p.dir, prepared, approvedFiles: ["test/r1.test.ts"] });

    expect(p.locks()?.["test/older.test.ts"]).toEqual(oldLock);
    expect(Object.keys(p.locks() ?? {}).sort()).toEqual(["test/older.test.ts", "test/r1.test.ts"]);
  });

  it("0003/R7: a spec test added to a file that existed before is not shown and the file is left untouched", async () => {
    const before = `import { it } from "vitest";\nit("unrelated", () => {});\n`;
    const after = before + testFile(T1);
    const p = project({
      existing: [{ path: "test/app.test.ts", content: before }],
      plan: [
        { path: "test/app.test.ts", content: after },
        { path: "test/r2.test.ts", content: testFile(T2) },
      ],
    });

    const prepared = await prepare(p);

    expect(prepared.candidates.map((t) => t.name)).toEqual([T2]);
    expect(p.read("test/app.test.ts")).toBe(after);
    expect(prepared.problems).toEqual([
      { file: "test/app.test.ts", reason: expect.stringContaining("new file"), removed: false },
    ]);
  });
});
