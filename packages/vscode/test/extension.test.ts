import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeFakeFlowProject,
  T1,
  T2,
  type FakeFlowOptions,
  type FakeFlowProject,
} from "../../cli/test/helpers/fakeFlowProject.js";
import { fake, ViewColumn, workspace, type FakePanel } from "./helpers/fakeVscode.js";

const projects: FakeFlowProject[] = [];

function project(opts: FakeFlowOptions = {}): FakeFlowProject {
  const p = makeFakeFlowProject(opts);
  projects.push(p);
  return p;
}

beforeEach(async () => {
  fake.panels.length = 0;
  fake.commands.clear();
  fake.lensProviders.length = 0;
  fake.messages.length = 0;
  const { activate } = await import("../src/extension.js");
  activate({ subscriptions: [] });
});

afterEach(async () => {
  workspace.textDocuments.length = 0;
  for (const panel of fake.panels) if (!panel.disposed) panel.dispose();
  // A command started by a closed screen may still be using the folder for a moment.
  for (const p of projects.splice(0)) await vi.waitFor(() => rmSync(p.dir, { recursive: true, force: true }), WAIT);
});

function lensesFor(fsPath: string) {
  return fake.lensProviders.flatMap((provider) => provider.provideCodeLenses({ uri: { fsPath } }));
}

/** Click the "Run spec" button of a spec file and return the screen that opens. */
async function clickRun(fsPath: string): Promise<FakePanel> {
  const { command } = lensesFor(fsPath)[0]!;
  await fake.commands.get(command.command)!(...(command.arguments ?? []));
  return fake.panels.at(-1)!;
}

function steps(html: string): string[] {
  return [...html.matchAll(/<li class="step (\w+)">\s*<span class="label">([^<]*)<\/span>/g)].map((m) => `${m[1]}: ${m[2]}`);
}

/** The value of each answer button still on the screen, e.g. "approve 0". */
function buttons(html: string): string[] {
  return [...html.matchAll(/<button[^>]* data-answer="(\w+)" data-test="(\d+)"/g)].map((m) => `${m[1]} ${m[2]}`);
}

const WAIT = { timeout: 20_000, interval: 20 };
const untilReview = (panel: FakePanel) => vi.waitFor(() => expect(buttons(panel.screen)).not.toEqual([]), WAIT);
const untilResult = (panel: FakePanel) => vi.waitFor(() => expect(panel.screen).toContain('class="result'), WAIT);

async function answerAll(panel: FakePanel) {
  await untilReview(panel);
  panel.send({ type: "answer", test: 0, approved: true });
  panel.send({ type: "answer", test: 1, approved: true });
}

describe("VS Code extension", { timeout: 60_000 }, () => {
  it("0007/R1: shows a Run spec button on the first line of a spec file, and on no other file", () => {
    const p = project();

    const lenses = lensesFor(p.specPath);

    expect(lenses).toHaveLength(1);
    expect(lenses[0]!.range.startLine).toBe(0);
    expect(lenses[0]!.command.title).toContain("Run spec");
    expect(lensesFor(join(p.dir, "README.md"))).toEqual([]);
    expect(lensesFor(join(dirname(p.specPath), "notes.md"))).toEqual([]);
  });

  it("0007/R1: the manifest starts the extension for Markdown files and points at the built code", async () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const built = readFileSync(new URL(`../${manifest.main}`, import.meta.url), "utf8");

    expect(manifest.activationEvents).toContain("onLanguage:markdown");
    expect(manifest.contributes.commands[0].command).toBe(lensesFor(project().specPath)[0]!.command.command);
    expect(built).toContain("activate");
  });

  it("0007/R2: clicking opens a screen beside the spec and runs the whole flow", async () => {
    const p = project({ passAfter: 1 });

    const panel = await clickRun(p.specPath);
    expect(panel.column).toBe(ViewColumn.Beside);
    expect(panel.title).toContain("0005-sample.md");
    await answerAll(panel);
    await untilResult(panel);

    expect(p.agentJobs()).toEqual(["write", "build"]);
    expect(p.lockedTests()).toEqual([T1, T2]);
  });

  it("0007/R2: saves unsaved changes to the spec before running it", async () => {
    const p = project({ specContent: "# Old\n", passAfter: 1 });
    workspace.textDocuments.push({
      uri: { fsPath: p.specPath },
      isDirty: true,
      save: async () => {
        writeFileSync(p.specPath, "# New\n\n## Requirements\n\n- R1: FRESH-REQUIREMENT.\n");
        return true;
      },
    });

    const panel = await clickRun(p.specPath);

    await vi.waitFor(() => expect(panel.screen).toContain("FRESH-REQUIREMENT"), WAIT);
  });

  it("0007/R2: clicking again while a spec runs shows its screen instead of starting a second run", async () => {
    const p = project({ passAfter: 1 });
    const panel = await clickRun(p.specPath);
    await untilReview(panel);

    await clickRun(p.specPath);

    expect(fake.panels).toHaveLength(1);
    expect(panel.revealed).toBe(1);
    expect(p.agentJobs()).toEqual(["write"]);
  });

  it("0007/R3: shows each step as running, then as done", async () => {
    const p = project({ passAfter: 2, maxAttempts: 5 });

    const panel = await clickRun(p.specPath);
    await answerAll(panel);
    await untilResult(panel);

    for (const label of [
      "Reading spec…",
      "Gathering requirements…",
      "Writing tests…",
      "Building: attempt 1/5…",
      "Building: attempt 2/5…",
    ]) {
      expect(panel.shown.some((html) => steps(html).at(-1) === `running: ${label}`)).toBe(true);
      expect(steps(panel.screen)).toContain(`done: ${label}`);
    }
    expect(steps(panel.screen).filter((s) => !s.startsWith("done"))).toEqual([]);
  });

  it("0007/R3: shows the current screen again when the page is reloaded", async () => {
    const panel = await clickRun(project().specPath);
    await untilReview(panel);
    const count = panel.shown.length;

    panel.send({ type: "ready" });

    expect(panel.shown).toHaveLength(count + 1);
    expect(panel.shown.at(-1)).toBe(panel.shown.at(-2));
  });

  it("0007/R4: lists the requirements, with special characters shown as text", async () => {
    const panel = await clickRun(project().specPath);
    await untilReview(panel);

    const firstWithList = panel.shown.find((html) => html.includes("Values can be saved."))!;
    expect(firstWithList).toContain("R1");
    expect(firstWithList).toContain("Old values expire &amp; &lt;vanish&gt;.");
    expect(steps(firstWithList).join()).not.toContain("Writing tests…");
  });

  it("0007/R5: shows each test with approve and reject, and continues only after every answer", async () => {
    const p = project({ passAfter: 1 });
    const panel = await clickRun(p.specPath);
    await untilReview(panel);
    expect(panel.screen).toContain("get returns the saved value");
    expect(panel.screen).toContain("test/r2.test.ts");
    expect(buttons(panel.screen)).toEqual(["approve 0", "reject 0", "approve 1", "reject 1"]);

    panel.send({ type: "answer", test: 1, approved: true });
    await vi.waitFor(() => expect(buttons(panel.screen)).toEqual(["approve 0", "reject 0"]), WAIT);
    await new Promise((r) => setTimeout(r, 300));
    expect(steps(panel.screen).at(-1)).toBe("running: Waiting for your approval…");

    panel.send({ type: "answer", test: 0, approved: false });
    await untilResult(panel);
    expect(p.lockedTests()).toEqual([T2]);
    expect(p.exists("test/r1.test.ts")).toBe(false);
  });

  it("0007/R6: ends with a passed result", async () => {
    const panel = await clickRun(project({ passAfter: 1 }).specPath);
    await answerAll(panel);
    await untilResult(panel);

    expect(panel.screen).toContain('class="result passed"');
    expect(panel.screen).toContain("Spec 0005 tests pass after 1 attempt.");
  });

  it("0007/R6: ends with a failed result and why", async () => {
    const panel = await clickRun(project({ maxAttempts: 1 }).specPath);
    await answerAll(panel);
    await untilResult(panel);

    expect(panel.screen).toContain('class="result failed"');
    expect(panel.screen).toContain("Spec 0005 tests still fail after 1 attempt.");
    expect(panel.screen).toContain("FAIL-MARKER &lt;expected&gt; &amp; missing");
  });

  it("0007/R7: shows which step failed and the error", async () => {
    const panel = await clickRun(project({ agentErrors: { write: "Please log in first" } }).specPath);
    await untilResult(panel);

    expect(steps(panel.screen).at(-1)).toBe("failed: Writing tests…");
    expect(panel.screen).toContain("Failed at: Writing tests…");
    expect(panel.screen).toContain("Please log in first");
  });

  it("0007/R7: closing the screen while it waits for answers ends the run, so the spec can be run again", async () => {
    const p = project({ passAfter: 1 });
    const first = await clickRun(p.specPath);
    await untilReview(first);

    first.dispose();
    await vi.waitFor(async () => expect(await clickRun(p.specPath)).not.toBe(first), WAIT);
    const second = fake.panels.at(-1)!;
    await answerAll(second);
    await untilResult(second);

    expect(second.screen).toContain('class="result passed"');
  });

  it("0008/R7: lists each commit with its ID and message", async () => {
    const panel = await clickRun(project({ passAfter: 1 }).specPath);
    await answerAll(panel);
    await untilResult(panel);

    const listed = [...panel.screen.matchAll(/<li class="commit"><code>([0-9a-f]{7,})<\/code> ([^<]*)<\/li>/g)].map((m) => m[2]);
    expect(listed).toEqual([
      "0005-sample: add the approved tests",
      "0005-sample: make the tests pass",
      "0005-sample: record the result",
    ]);
  });

  it("0008/R1,R7: names the uncommitted files, and shows no commits when none were made", async () => {
    const p = project({ passAfter: 1 });
    writeFileSync(join(p.dir, "mine.txt"), "x");

    const panel = await clickRun(p.specPath);
    await untilResult(panel);

    expect(panel.screen).toContain("Failed at: Checking for uncommitted changes…");
    expect(panel.screen).toContain("mine.txt");
    expect(panel.screen).not.toContain("<h2>Commits</h2>");
  });
});
