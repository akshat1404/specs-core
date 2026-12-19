import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initRepo } from "./git.js";

// A fake test runner. Once a `pass` file exists, everything passes. Before
// that, only a run of a single test passes: one listed in `passing`, or one
// listed in `passingOnceBuilt` after the agent was asked to build.
const FAKE_TEST = `import { existsSync, readFileSync } from "node:fs";
const { passing, passingOnceBuilt } = JSON.parse(readFileSync("flow.json", "utf8"));
const name = process.argv[2].replace(/\\\\(.)/g, "$1");
if (existsSync("pass") || passing.includes(name)) process.exit(0);
if (existsSync("src/impl.txt") && passingOnceBuilt.includes(name)) process.exit(0);
console.log("FAIL-MARKER <expected> & missing");
process.exit(1);
`;

// A fake agent. It tells from the prompt whether it is asked to write tests,
// remove tests or build, and logs that. Files are written as planned, removed
// when a test they hold is named in the prompt. Building writes src/impl.txt,
// and creates the `pass` file on build call number `passAfter`.
const FAKE_AGENT = `import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const plan = JSON.parse(readFileSync("flow.json", "utf8"));
const job = prompt.startsWith("You are writing") ? "write" : prompt.startsWith("You are removing") ? "remove" : "build";
appendFileSync("agent-jobs.log", job + "\\n");
if (plan.agentErrors[job]) {
  console.error(plan.agentErrors[job]);
  process.exit(1);
}
if (job === "write") {
  for (const [file, name] of Object.entries(plan.tests)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'it("' + name + '", () => {});');
  }
  for (const file of plan.alsoWrites) writeFileSync(file, "helper");
} else if (job === "remove") {
  for (const [file, name] of Object.entries(plan.tests)) if (prompt.includes(name)) rmSync(file, { force: true });
} else {
  const builds = readFileSync("agent-jobs.log", "utf8").split("\\n").filter((l) => l === "build").length;
  mkdirSync("src", { recursive: true });
  writeFileSync("src/impl.txt", "build " + builds);
  if (builds >= plan.passAfter) writeFileSync("pass", "");
}
`;

export const FLOW_SPEC = `# Sample

## Requirements

- R1: Values can be saved.
- R2: Old values expire & <vanish>.
`;

export const T1 = "0005/R1: get returns the saved value";
export const T2 = "0005/R2: an entry is gone after its TTL";

export interface FakeFlowOptions {
  specContent?: string;
  /** Test name each planned test file holds, by path. */
  tests?: Record<string, string>;
  /** Names of tests that pass before anything is built. */
  passing?: string[];
  /** Names of tests that pass on their own once the agent was asked to build. */
  passingOnceBuilt?: string[];
  /** Other files the agent writes along with the tests. */
  alsoWrites?: string[];
  /** Build call after which the tests pass. Omit for "never". */
  passAfter?: number;
  maxAttempts?: number;
  /** Makes the agent print this and exit with code 1 for that kind of job. */
  agentErrors?: { write?: string; remove?: string; build?: string };
}

export interface FakeFlowProject {
  dir: string;
  specPath: string;
  /** What the agent was asked to do, in order: "write", "remove" or "build". */
  agentJobs(): string[];
  lockedTests(): string[];
  exists(path: string): boolean;
}

export function makeFakeFlowProject(opts: FakeFlowOptions = {}): FakeFlowProject {
  const dir = mkdtempSync(join(tmpdir(), "specs-core-flow-"));
  const specPath = join(dir, "specs-core", "specs", "0005-sample.md");
  mkdirSync(dirname(specPath), { recursive: true });
  writeFileSync(specPath, opts.specContent ?? FLOW_SPEC);
  writeFileSync(
    join(dir, "specs-core", "config.json"),
    JSON.stringify({
      testCommand: 'node fake-test.mjs "{filter}"',
      agentCommand: "node fake-agent.mjs",
      maxAttempts: opts.maxAttempts ?? 3,
    }),
  );
  writeFileSync(join(dir, "fake-test.mjs"), FAKE_TEST);
  writeFileSync(join(dir, "fake-agent.mjs"), FAKE_AGENT);
  writeFileSync(
    join(dir, "flow.json"),
    JSON.stringify({
      tests: opts.tests ?? { "test/r1.test.ts": T1, "test/r2.test.ts": T2 },
      passing: opts.passing ?? [],
      passingOnceBuilt: opts.passingOnceBuilt ?? [],
      alsoWrites: opts.alsoWrites ?? [],
      passAfter: opts.passAfter,
      agentErrors: opts.agentErrors ?? {},
    }),
  );

  initRepo(dir, ["agent-jobs.log"]);

  const readIfExists = (path: string) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : "");
  return {
    dir,
    specPath,
    agentJobs: () => readIfExists("agent-jobs.log").split("\n").filter((l) => l.length > 0),
    lockedTests: () =>
      ((JSON.parse(readIfExists("specs-core/locks.json") || "{}")["0005"] ?? []) as { test: string }[]).map((e) => e.test),
    exists: (path) => existsSync(join(dir, path)),
  };
}
