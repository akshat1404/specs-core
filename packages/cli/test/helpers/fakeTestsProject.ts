import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initRepo } from "./git.js";

// A fake test runner for one test at a time. It records the filter it was
// given, removes regex escaping, and passes only if that test name is listed
// in passing.json.
const FAKE_TEST = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const filter = process.argv[2];
appendFileSync("test-filters.log", filter + "\\n");
const name = filter.replace(/\\\\(.)/g, "$1");
const passing = existsSync("passing.json") ? JSON.parse(readFileSync("passing.json", "utf8")) : [];
process.exit(passing.includes(name) ? 0 : 1);
`;

// A fake agent. It saves the prompt it receives on stdin (as prompt.txt, and
// as prompt-<n>.txt for call n). On call 1 it applies agent-plan.json. On a
// later call n it applies agent-plan-<n>.json if that exists. Otherwise it acts
// as a well-behaved remover: in every *.test.ts file it deletes each test in
// testFile() format whose name appears in the prompt, and deletes a file left
// with no tests. A plan entry is { path, content } or { path, delete: true }.
const FAKE_AGENT = `import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const n = existsSync("agent-calls") ? Number(readFileSync("agent-calls", "utf8")) + 1 : 1;
writeFileSync("agent-calls", String(n));
writeFileSync("prompt.txt", prompt);
writeFileSync("prompt-" + n + ".txt", prompt);
const planFile = n === 1 ? "agent-plan.json" : "agent-plan-" + n + ".json";
const NL = String.fromCharCode(10);
const removeNamed = (content) => {
  let out = content;
  let pos = 0;
  for (;;) {
    const start = out.indexOf('it("', pos);
    if (start < 0) return out;
    const end = out.indexOf('"', start + 4);
    const name = out.slice(start + 4, end);
    const block = 'it("' + name + '", () => {' + NL + '  throw new Error("not implemented");' + NL + '});' + NL;
    if (prompt.includes(name) && out.startsWith(block, start)) {
      out = out.slice(0, start) + out.slice(start + block.length);
      pos = start;
    } else {
      pos = end;
    }
  }
};
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", ".git", "specs-core"].includes(entry.name)) walk(full);
    } else if (entry.name.endsWith(".test.ts")) {
      const before = readFileSync(full, "utf8");
      const after = removeNamed(before);
      if (after === before) continue;
      if (after.includes("it(")) writeFileSync(full, after);
      else rmSync(full);
    }
  }
};
if (existsSync(planFile)) {
  for (const file of JSON.parse(readFileSync(planFile, "utf8"))) {
    if (file.delete) {
      rmSync(file.path, { force: true });
    } else {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content);
    }
  }
} else if (n > 1) {
  walk(".");
}
`;

export const TESTS_SPEC_CONTENT = `# Sample cache

## Goal

SPEC-GOAL-MARKER: a small cache.

## Requirements

- R1: Values can be saved.
- R2: Old values expire.
- R3: The cache has a size limit.

## Out of scope

- Persistence.
`;

/** The content of a test file holding one test with the given names. */
export function testFile(...names: string[]): string {
  return (
    `import { it } from "vitest";\n` +
    names.map((name) => `it("${name}", () => {\n  throw new Error("not implemented");\n});\n`).join("")
  );
}

export interface PlannedFile {
  path: string;
  /** New content. Ignored when `delete` is true. */
  content?: string;
  delete?: boolean;
}

export interface FakeTestsProjectOptions {
  /** Spec file name inside specs-core/specs/. */
  specName?: string;
  specContent?: string;
  /** Files the fake agent writes on its first call, paths relative to the project. */
  plan?: PlannedFile[];
  /** Plans for later agent calls, keyed by call number (2, 3, ...). A later call without a plan removes the tests named in its prompt. */
  laterPlans?: Record<number, PlannedFile[]>;
  /** Test names the fake runner reports as passing. */
  passing?: string[];
  /** Contents of CLAUDE.md. Omit for no CLAUDE.md. */
  claudeMd?: string;
  /** Files that exist before the agent runs. */
  existing?: PlannedFile[];
  /** Contents of specs-core/locks.json before the run. */
  locks?: unknown;
}

export interface FakeTestsProject {
  dir: string;
  specPath: string;
  agentCalls(): number;
  /** The prompt of the last agent call, or of call `n` when given. */
  prompt(n?: number): string;
  testFilters(): string[];
  exists(path: string): boolean;
  read(path: string): string;
  locks(): Record<string, unknown> | undefined;
}

export function makeFakeTestsProject(opts: FakeTestsProjectOptions = {}): FakeTestsProject {
  const dir = mkdtempSync(join(tmpdir(), "specs-core-tests-"));
  const specName = opts.specName ?? "0005-cache.md";
  mkdirSync(join(dir, "specs-core", "specs"), { recursive: true });
  writeFileSync(
    join(dir, "specs-core", "config.json"),
    JSON.stringify(
      { testCommand: 'node fake-test.mjs "{filter}"', agentCommand: "node fake-agent.mjs", maxAttempts: 3 },
      null,
      2,
    ),
  );
  const specPath = join(dir, "specs-core", "specs", specName);
  writeFileSync(specPath, opts.specContent ?? TESTS_SPEC_CONTENT);
  writeFileSync(join(dir, "fake-test.mjs"), FAKE_TEST);
  writeFileSync(join(dir, "fake-agent.mjs"), FAKE_AGENT);
  writeFileSync(join(dir, "agent-plan.json"), JSON.stringify(opts.plan ?? []));
  for (const [call, plan] of Object.entries(opts.laterPlans ?? {})) {
    writeFileSync(join(dir, `agent-plan-${call}.json`), JSON.stringify(plan));
  }
  writeFileSync(join(dir, "passing.json"), JSON.stringify(opts.passing ?? []));
  if (opts.claudeMd !== undefined) writeFileSync(join(dir, "CLAUDE.md"), opts.claudeMd);
  for (const file of opts.existing ?? []) {
    mkdirSync(dirname(join(dir, file.path)), { recursive: true });
    writeFileSync(join(dir, file.path), file.content ?? "");
  }
  if (opts.locks !== undefined) {
    writeFileSync(join(dir, "specs-core", "locks.json"), JSON.stringify(opts.locks, null, 2));
  }

  initRepo(dir, ["test-filters.log", "agent-calls", "prompt*.txt"]);

  const path = (p: string) => join(dir, p);
  return {
    dir,
    specPath,
    agentCalls: () => (existsSync(path("agent-calls")) ? Number(readFileSync(path("agent-calls"), "utf8")) : 0),
    prompt: (n?: number) => readFileSync(path(n === undefined ? "prompt.txt" : `prompt-${n}.txt`), "utf8"),
    testFilters: () =>
      existsSync(path("test-filters.log"))
        ? readFileSync(path("test-filters.log"), "utf8").split("\n").filter((l) => l.length > 0)
        : [],
    exists: (p: string) => existsSync(path(p)),
    read: (p: string) => readFileSync(path(p), "utf8"),
    locks: () =>
      existsSync(path("specs-core/locks.json"))
        ? (JSON.parse(readFileSync(path("specs-core/locks.json"), "utf8")) as Record<string, unknown>)
        : undefined,
  };
}
