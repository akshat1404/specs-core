import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runFlow, type CandidateTest, type FlowEvent } from "../src/core/index.js";
import { FLOW_SPEC, makeFakeFlowProject, T1, type FakeFlowOptions, type FakeFlowProject } from "./helpers/fakeFlowProject.js";
import { commitAll, filesIn, git, subjects, uncommitted } from "./helpers/git.js";

const SPEC = "specs-core/specs/0005-sample.md";
const WRITE_SPEC = "0005-sample: write the spec";
const ADD_TESTS = "0005-sample: add the approved tests";
const ADD_SUPPORT = "0005-sample: add files written with the tests";
const ADD_CODE = "0005-sample: make the tests pass";
const ADD_RESULT = "0005-sample: record the result";
const HEADING = "## Result (written by the tool, verified)";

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

function write(p: FakeFlowProject, file: string, content: string) {
  writeFileSync(join(p.dir, file), content);
}

const specText = (p: FakeFlowProject) => readFileSync(p.specPath, "utf8");
/** The short ID of the commit with this subject. */
const idOf = (p: FakeFlowProject, subject: string) =>
  git(p.dir, "log", "--format=%h %s").split("\n").find((l) => l.endsWith(` ${subject}`))!.split(" ")[0]!;

describe("commits and results (core)", { timeout: 60_000 }, () => {
  it("0008/R1: stops before doing anything and names every changed, staged, deleted and new file", async () => {
    const p = project({ passAfter: 1 });
    write(p, "old name.txt", "x");
    write(p, "gone.txt", "x");
    commitAll(p.dir, "More files");
    write(p, "old name.txt", "changed");
    rmSync(join(p.dir, "gone.txt"));
    mkdirSync(join(p.dir, "src", "[id]"), { recursive: true });
    write(p, "src/[id]/é.txt", "new");
    write(p, "staged.txt", "new");
    git(p.dir, "add", "staged.txt");
    write(p, SPEC, `${FLOW_SPEC}\nEdited.\n`);

    const { events, result } = await flow(p);

    expect(result).toMatchObject({ status: "failed", failedStep: "Checking for uncommitted changes…" });
    for (const file of ["old name.txt", "gone.txt", "src/[id]/é.txt", "staged.txt"]) expect(result.message).toContain(file);
    expect(result.message).not.toContain("0005-sample.md");
    expect(events[0]).toMatchObject({ type: "step-start", label: "Checking for uncommitted changes…" });
    expect(p.agentJobs()).toEqual([]);
    expect(subjects(p.dir)).toEqual(["More files"]);
  });

  it("0008/R1: says so when the project is not a git repository", async () => {
    const p = project({ passAfter: 1 });
    rmSync(join(p.dir, ".git"), { recursive: true, force: true });

    const { result } = await flow(p);

    expect(result.status).toBe("failed");
    expect(result.message).toContain("not a git repository");
    expect(p.agentJobs()).toEqual([]);
  });

  it("0008/R1: a run stopped before approval takes its tests away, so the next run is not blocked", async () => {
    const p = project({ passAfter: 1 });
    write(p, "test.test.ts", "// mine\n");
    commitAll(p.dir, "My test");
    const abort = new AbortController();

    await runFlow({
      cwd: p.dir,
      specPath: p.specPath,
      signal: abort.signal,
      review: () => {
        abort.abort();
        return new Promise(() => {});
      },
    });

    expect(uncommitted(p.dir)).toEqual([]);
    expect(p.exists("test.test.ts")).toBe(true);
    expect((await flow(p)).result.status).toBe("passed");
  });

  it("0008/R1: stopping a run never throws, even when its tests cannot be taken away", async () => {
    const p = project();
    const abort = new AbortController();

    const result = await runFlow({
      cwd: p.dir,
      specPath: p.specPath,
      signal: abort.signal,
      review: () => {
        rmSync(p.dir, { recursive: true, force: true });
        abort.abort();
        return new Promise(() => {});
      },
    });

    expect(result.status).toBe("cancelled");
    expect(result.message).toContain("could not be removed");
  });

  it("0008/R2: commits a new spec, and only the spec, before the agent is called", async () => {
    const p = project({ agentErrors: { write: "stop here" } });
    git(p.dir, "rm", "-q", "--cached", SPEC);
    git(p.dir, "commit", "-q", "-m", "Forget the spec");

    await flow(p);

    expect(subjects(p.dir)).toEqual(["Forget the spec", WRITE_SPEC]);
    expect(filesIn(p.dir, WRITE_SPEC)).toEqual([SPEC]);
  });

  it("0008/R2: commits an edited spec, and makes no commit for one already committed", async () => {
    const edited = project({ agentErrors: { write: "stop here" } });
    write(edited, SPEC, `${FLOW_SPEC}\nEdited.\n`);
    const committed = project({ agentErrors: { write: "stop here" } });

    await flow(edited);
    await flow(committed);

    expect(subjects(edited.dir)).toEqual([WRITE_SPEC]);
    expect(subjects(committed.dir)).toEqual([]);
  });

  it("0008/R3: commits the approved tests on their own, before the agent builds", async () => {
    const p = project({ passAfter: 1 });
    let atBuild: string[] | undefined;

    await runFlow({
      cwd: p.dir,
      specPath: p.specPath,
      review: async () => true,
      onEvent: (e) => {
        if (e.type === "step-start" && e.step === "build-1") atBuild = subjects(p.dir);
      },
    });

    expect(atBuild).toEqual([ADD_TESTS]);
    expect(filesIn(p.dir, ADD_TESTS)).toEqual(["specs-core/locks.json", "test/r1.test.ts", "test/r2.test.ts"]);
  });

  it("0008/R3: other files the agent wrote with the tests go in a separate commit", async () => {
    const p = project({ passAfter: 1, alsoWrites: ["test/helper.ts"] });

    await flow(p);

    expect(subjects(p.dir)).toEqual([ADD_TESTS, ADD_SUPPORT, ADD_CODE, ADD_RESULT]);
    expect(filesIn(p.dir, ADD_TESTS)).not.toContain("test/helper.ts");
    expect(filesIn(p.dir, ADD_SUPPORT)).toEqual(["test/helper.ts"]);
  });

  it("0008/R1,R3: after a rejection the approved test is committed, so the spec can be run again", async () => {
    const p = project({ passAfter: 1 });

    const first = await flow(p, async (test) => test.name === T1);
    expect(first.result.status).toBe("failed");
    expect(subjects(p.dir)).toEqual([ADD_TESTS]);
    expect(filesIn(p.dir, ADD_TESTS)).toEqual(["specs-core/locks.json", "test/r1.test.ts"]);
    expect(uncommitted(p.dir)).toEqual([]);

    expect((await flow(p)).result.status).toBe("passed");
  });

  it("0008/R3: a rejected test the agent did not remove is not committed", async () => {
    const p = project({ agentErrors: { remove: "no" } });

    const { result } = await flow(p, async (test) => test.name === T1);

    expect(result.message).toContain("Remove them by hand");
    expect(filesIn(p.dir, ADD_TESTS)).toEqual(["specs-core/locks.json", "test/r1.test.ts"]);
    expect(uncommitted(p.dir)).toEqual(["?? test/r2.test.ts"]);
  });

  it("0008/R4: commits the code when the spec passes, and leaves nothing uncommitted", async () => {
    const p = project({ passAfter: 2 });

    await flow(p);

    expect(subjects(p.dir)).toEqual([ADD_TESTS, ADD_CODE, ADD_RESULT]);
    expect(filesIn(p.dir, ADD_CODE)).toEqual(["pass", "src/impl.txt"]);
    expect(uncommitted(p.dir)).toEqual([]);
  });

  it("0008/R4: commits nothing after the tests when the spec fails, and leaves the changes in place", async () => {
    const p = project({ maxAttempts: 2 });

    const { result } = await flow(p);

    expect(result.status).toBe("failed");
    expect(subjects(p.dir)).toEqual([ADD_TESTS]);
    expect(readFileSync(join(p.dir, "src/impl.txt"), "utf8")).toBe("build 2");
    expect(uncommitted(p.dir)).toEqual([`M ${SPEC}`, "?? src/impl.txt"]);
  });

  it("0008/R4: says what git printed when a commit is refused", async () => {
    const p = project({ passAfter: 1 });
    writeFileSync(join(p.dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho HOOK-SAYS-NO\nexit 1\n", { mode: 0o755 });

    const { result } = await flow(p);

    expect(result).toMatchObject({ status: "failed", failedStep: "Recording your decisions…" });
    expect(result.message).toContain("HOOK-SAYS-NO");
    expect(p.agentJobs()).toEqual(["write"]);
  });

  it("0008/R5: every commit message starts with the spec's name", async () => {
    const p = project({ passAfter: 1, alsoWrites: ["test/helper.ts"] });
    write(p, SPEC, `${FLOW_SPEC}\nEdited.\n`);

    await flow(p);

    expect(subjects(p.dir)).toHaveLength(5);
    for (const subject of subjects(p.dir)) expect(subject).toMatch(/^0005-sample: /);
  });

  it("0008/R6: adds a committed Result section with the commits, files and requirements", async () => {
    const p = project({ passAfter: 1 });

    await flow(p);

    expect(specText(p).replaceAll("\r\n", "\n")).toBe(
      `${FLOW_SPEC}\n${HEADING}\n\n` +
        `- Commits: ${idOf(p, ADD_TESTS)}, ${idOf(p, ADD_CODE)}\n` +
        `- Files changed: pass, specs-core/locks.json, src/impl.txt, test/r1.test.ts, test/r2.test.ts\n` +
        `- R1 ✅  R2 ✅\n`,
    );
    expect(filesIn(p.dir, ADD_RESULT)).toEqual([SPEC]);
  });

  it("0008/R6: after a failed run, says which requirements failed and which files are not committed", async () => {
    const p = project({ maxAttempts: 1, passingOnceBuilt: [T1] });

    await flow(p);

    expect(specText(p)).toContain(`- Commits: ${idOf(p, ADD_TESTS)}\n`);
    expect(specText(p)).toContain("- Files changed: specs-core/locks.json, test/r1.test.ts, test/r2.test.ts\n");
    expect(specText(p)).toContain("- Files changed but not committed: src/impl.txt\n");
    expect(specText(p)).toContain("- R1 ✅  R2 ❌\n");
  });

  it("0008/R6: a later run replaces the Result, lists the commits of every run and keeps other sections", async () => {
    const p = project({ maxAttempts: 1 });
    await flow(p);
    rmSync(join(p.dir, "src"), { recursive: true });
    write(p, SPEC, `${specText(p)}\n## Notes\n\nKeep me.\n`);
    write(p, "flow.json", JSON.stringify({ ...JSON.parse(readFileSync(join(p.dir, "flow.json"), "utf8")), passAfter: 1 }));
    git(p.dir, "commit", "-q", "-m", "Fix the plan", "flow.json");

    // The approved tests are written again as they were, so there is nothing new to review.
    const { result } = await flow(p);

    expect(result.status).toBe("passed");
    expect(specText(p).split(HEADING)).toHaveLength(2);
    expect(specText(p)).toContain(
      `- Commits: ${idOf(p, ADD_TESTS)}, ${idOf(p, WRITE_SPEC)}, ${idOf(p, ADD_CODE)}\n`,
    );
    expect(specText(p)).toContain("- R1 ✅  R2 ✅\n\n## Notes\n\nKeep me.\n");
    expect(specText(p)).not.toContain("❌");
  });

  it("0008/R6: keeps the line endings of a spec written with CRLF", async () => {
    const p = project({ passAfter: 1, specContent: FLOW_SPEC.replaceAll("\n", "\r\n") });

    await flow(p);

    expect(specText(p)).toContain(`${HEADING}\r\n\r\n- Commits: `);
    expect(specText(p).replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("0008/R7: reports each commit, with its ID and message, when it is made", async () => {
    const p = project({ passAfter: 1 });

    const { events } = await flow(p);

    expect(events.filter((e) => e.type === "commit")).toEqual(
      [ADD_TESTS, ADD_CODE, ADD_RESULT].map((message) => ({ type: "commit", commit: { id: idOf(p, message), message } })),
    );
  });

  it("0008/R2,R3,R4: a project in a subfolder of its repository only looks at and commits its own files", async () => {
    const p = project({ passAfter: 1 });
    const app = join(p.dir, "app");
    mkdirSync(app);
    for (const path of ["specs-core", "fake-test.mjs", "fake-agent.mjs", "flow.json"]) git(p.dir, "mv", path, `app/${path}`);
    git(p.dir, "commit", "-q", "-m", "Move");
    write(p, "outside.txt", "mine");
    git(p.dir, "add", "outside.txt");

    const result = await runFlow({ cwd: app, specPath: SPEC, review: async () => true });

    expect(result.status).toBe("passed");
    expect(filesIn(p.dir, ADD_CODE)).toEqual(["app/pass", "app/src/impl.txt"]);
    expect(readFileSync(join(app, SPEC), "utf8")).toContain("- Files changed: pass, specs-core/locks.json, src/impl.txt");
    expect(uncommitted(p.dir)).toContain("A  outside.txt");
  });
});
