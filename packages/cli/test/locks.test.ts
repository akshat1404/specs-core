import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runSpec, type RunEvent } from "../src/core/index.js";
import { makeFakeProject, type FakeProject } from "./helpers/fakeProject.js";

const LOCKS = "specs-core/locks.json";
const A = "test/a.test.ts";
const B = "test/b.test.ts";
const A_TEXT = "// approved a\n";
const B_TEXT = "// approved b\n";

const projects: FakeProject[] = [];

function project(opts: Parameters<typeof makeFakeProject>[0] = {}): FakeProject {
  const p = makeFakeProject(opts);
  projects.push(p);
  return p;
}

async function run(p: FakeProject) {
  const events: RunEvent[] = [];
  const result = await runSpec({ cwd: p.dir, specPath: p.specPath, onEvent: (e) => events.push(e) });
  return { result, restored: events.filter((e) => e.type === "locks-restored") };
}

/** The rule Claude Code needs to refuse edits to one file: an absolute path, starting with two slashes. */
function denyRule(p: FakeProject, escapedFile: string): string {
  const root = p.dir.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
  return `Edit(/${root}/${escapedFile})`;
}

afterEach(() => {
  for (const p of projects.splice(0)) rmSync(p.dir, { recursive: true, force: true });
});

describe("locks during a run (core)", { timeout: 30_000 }, () => {
  it("0005/R1: every agent call gets a deny rule for each locked file, whichever spec locked it", async () => {
    const p = project({
      locked: { [A]: A_TEXT, [B]: B_TEXT },
      lockSpecs: { [A]: "0001" },
      files: { "test/free.test.ts": "// not locked\n" },
      maxAttempts: 2,
    });

    await run(p);

    for (const call of [1, 2]) {
      expect(p.agentInvocation(call).settings).toEqual({
        permissions: { deny: [denyRule(p, LOCKS), denyRule(p, A), denyRule(p, B)] },
      });
    }
  });

  it("0005/R1: special characters in a locked path are escaped, so the rule matches that file only", async () => {
    const p = project({ locked: { "app/[id]/(group)/my $page.test.ts": A_TEXT }, maxAttempts: 1 });

    await run(p);

    expect(p.agentInvocation(1).settings?.permissions?.deny).toEqual([
      denyRule(p, "app/\\[id\\]/(group)/my $page.test.ts"),
      denyRule(p, LOCKS),
    ]);
  });

  it("0005/R1: the settings file is outside the project and is gone after the run", async () => {
    const p = project({ locked: { [A]: A_TEXT }, passAfter: 1 });

    await run(p);

    const { args } = p.agentInvocation(1);
    expect(args[0]).toBe("--settings");
    expect(args[1]!.startsWith(p.dir)).toBe(false);
    expect(existsSync(args[1]!)).toBe(false);
  });

  it("0005/R2: a changed file is put back before the tests run", async () => {
    const p = project({ locked: { [A]: A_TEXT }, agentEdits: [{ [A]: "// weakened\n" }], passAfter: 1 });

    const { result, restored } = await run(p);

    expect(p.seenByTests(2, A)?.toString()).toBe(A_TEXT);
    expect(readFileSync(join(p.dir, A), "utf8")).toBe(A_TEXT);
    expect(restored).toHaveLength(1);
    expect(result).toMatchObject({ status: "passed", attempts: 1 });
  });

  it("0005/R2: a deleted file is put back before the tests run, even when its folder is gone", async () => {
    const p = project({ locked: { [A]: A_TEXT }, agentEdits: [{ test: null }], passAfter: 1 });

    const { restored } = await run(p);

    expect(p.seenByTests(2, A)?.toString()).toBe(A_TEXT);
    expect(restored).toHaveLength(1);
  });

  it("0005/R2: the file comes back byte for byte", async () => {
    const bytes = Buffer.from([0xef, 0xbb, 0xbf, 0x2f, 0x2f, 0xff, 0xfe, 0x0d, 0x0a, 0x00, 0x0a]);
    const p = project({ locked: { [A]: bytes }, agentEdits: [{ [A]: "x" }], maxAttempts: 1 });

    const { restored } = await run(p);

    expect(restored).toHaveLength(1);
    expect(readFileSync(join(p.dir, A)).equals(bytes)).toBe(true);
  });

  it("0005/R2: the file is put back even when the agent also rewrites locks.json", async () => {
    const p = project({
      locked: { [A]: A_TEXT },
      agentEdits: [{ [A]: "// weakened\n", "specs-core/locks.json": "{}" }],
      passAfter: 1,
    });

    await run(p);

    expect(p.seenByTests(2, A)?.toString()).toBe(A_TEXT);
  });

  it("0005/R2: every attempt is checked, including the last", async () => {
    const edit = { [A]: "// weakened\n" };
    const p = project({ locked: { [A]: A_TEXT }, agentEdits: [edit, edit], maxAttempts: 2 });

    const { restored } = await run(p);

    expect(p.seenByTests(2, A)?.toString()).toBe(A_TEXT);
    expect(p.seenByTests(3, A)?.toString()).toBe(A_TEXT);
    expect(restored).toHaveLength(2);
  });

  it("0005/R2: a test file that is not locked is left as the agent wrote it", async () => {
    const p = project({
      locked: { [A]: A_TEXT },
      files: { "test/free.test.ts": "// old\n" },
      agentEdits: [{ [A]: "x", "test/free.test.ts": "// new\n" }],
      maxAttempts: 1,
    });

    const { restored } = await run(p);

    expect(restored).toEqual([{ type: "locks-restored", attempt: 1, maxAttempts: 1, files: [A] }]);
    expect(readFileSync(join(p.dir, "test/free.test.ts"), "utf8")).toBe("// new\n");
  });

  it("0005/R3: the next prompt, and only that one, names the files whose changes were undone", async () => {
    const p = project({
      locked: { [A]: A_TEXT, [B]: B_TEXT },
      agentEdits: [{ [A]: "// weakened\n" }],
      maxAttempts: 3,
    });

    await run(p);

    expect(p.prompt(1)).not.toMatch(/undone/i);
    expect(p.prompt(2)).toMatch(/undone/i);
    expect(p.prompt(2)).toContain(`- ${A}`);
    expect(p.prompt(2)).not.toContain(B);
    expect(p.prompt(2)).toContain("FAIL-MARKER test run 2");
    expect(p.prompt(3)).not.toMatch(/undone/i);
  });

  it("0005/R4: the result counts the attempts after which files were put back, not the files", async () => {
    const both = { [A]: "x", [B]: null };
    const p = project({
      locked: { [A]: A_TEXT, [B]: B_TEXT },
      agentEdits: [both, {}, both],
      passAfter: 3,
      maxAttempts: 5,
    });

    const { result } = await run(p);

    expect(result).toEqual({ status: "passed", specId: "0002", attempts: 3, timesRestored: 2 });
  });

  it("0005/R4: the result says 0 when no locked file was touched", async () => {
    const p = project({ locked: { [A]: A_TEXT }, maxAttempts: 1 });

    const { result } = await run(p);

    expect(result).toEqual({ status: "failed", specId: "0002", attempts: 1, timesRestored: 0 });
  });

  it("0005/R5: a locked file changed or missing before the run stops it before any test or agent call", async () => {
    const p = project({
      locked: { [A]: A_TEXT, [B]: B_TEXT, "test/c.test.ts": "// c\n" },
      lockSpecs: { [A]: "0001" },
      initiallyPassing: true,
    });
    writeFileSync(join(p.dir, A), "// edited by hand\n");
    rmSync(join(p.dir, B));

    const error = await run(p).then(
      () => undefined,
      (e: Error) => e,
    );

    expect(error?.message).toContain(A);
    expect(error?.message).toContain(B);
    expect(error?.message).not.toContain("test/c.test.ts");
    expect(p.testRuns()).toBe(0);
    expect(p.agentCalls()).toBe(0);
    expect(readFileSync(join(p.dir, A), "utf8")).toBe("// edited by hand\n");
  });
});
