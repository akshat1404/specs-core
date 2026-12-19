import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { initRepo } from "./git.js";

// A fake test runner. It records the filter it was given, then passes only
// once a `pass` file exists. On failure it prints a marker naming the run.
// It also records what each file listed in `watch.json` held at that moment.
const FAKE_TEST = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const n = existsSync("test-runs") ? Number(readFileSync("test-runs", "utf8")) + 1 : 1;
writeFileSync("test-runs", String(n));
appendFileSync("test-filters.log", process.argv[2] + "\\n");
if (existsSync("watch.json")) {
  const files = JSON.parse(readFileSync("watch.json", "utf8"));
  const saw = files.map((f) => [f, existsSync(f) ? readFileSync(f, "base64") : null]);
  writeFileSync("saw-" + n + ".json", JSON.stringify(Object.fromEntries(saw)));
}
if (existsSync("pass")) {
  console.log("all tests passed");
  process.exit(0);
}
console.log("FAIL-MARKER test run " + n);
process.exit(1);
`;

// A fake agent. It saves each prompt it receives on stdin, and creates the
// `pass` file once it has been called `pass-after` times. It also saves its
// arguments and the settings file they point to, and makes the file changes
// `agent-edits.json` lists for this call (null deletes the file).
const FAKE_AGENT = `import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const n = existsSync("agent-calls") ? Number(readFileSync("agent-calls", "utf8")) + 1 : 1;
writeFileSync("agent-calls", String(n));
writeFileSync("prompt-" + n + ".txt", prompt);
const args = process.argv.slice(2);
const settingsPath = args[args.indexOf("--settings") + 1];
const settings = args.includes("--settings") ? JSON.parse(readFileSync(settingsPath, "utf8")) : null;
writeFileSync("agent-args-" + n + ".json", JSON.stringify({ args, settings }));
const edits = existsSync("agent-edits.json") ? JSON.parse(readFileSync("agent-edits.json", "utf8")) : [];
for (const [file, content] of Object.entries(edits[n - 1] ?? {})) {
  if (content === null) rmSync(file, { recursive: true });
  else writeFileSync(file, content);
}
const passAfter = existsSync("pass-after") ? Number(readFileSync("pass-after", "utf8")) : Infinity;
if (n >= passAfter) writeFileSync("pass", "");
`;

export const SPEC_CONTENT = `# Sample spec

## Requirements
- R1: SPEC-BODY-MARKER does something.
`;

export interface FakeProjectOptions {
  /** Spec file name inside specs-core/specs/. */
  specName?: string;
  /** Agent call after which the tests pass. Omit for "never". */
  passAfter?: number;
  /** Tests pass before the agent runs at all. */
  initiallyPassing?: boolean;
  maxAttempts?: number;
  /** Files holding approved tests, by path, recorded in locks.json under spec 0002 unless `lockSpecs` says otherwise. */
  locked?: Record<string, string | Buffer>;
  /** Spec ID each locked file belongs to. */
  lockSpecs?: Record<string, string>;
  /** Other files to create. */
  files?: Record<string, string>;
  /** File changes the agent makes, one entry per call. `null` deletes the file or folder. */
  agentEdits?: Record<string, string | null>[];
}

export interface FakeProject {
  dir: string;
  specPath: string;
  agentCalls(): number;
  testRuns(): number;
  testFilters(): string[];
  prompt(n: number): string;
  /** The arguments the agent got on its nth call, and the settings file they point to. */
  agentInvocation(n: number): { args: string[]; settings: { permissions?: { deny?: string[] } } | null };
  /** What a locked file held when the tests ran for the nth time. Undefined if it did not exist. */
  seenByTests(n: number, file: string): Buffer | undefined;
}

export function makeFakeProject(opts: FakeProjectOptions = {}): FakeProject {
  const dir = mkdtempSync(join(tmpdir(), "specs-core-run-"));
  const specName = opts.specName ?? "0002-sample.md";
  mkdirSync(join(dir, "specs-core", "specs"), { recursive: true });
  writeFileSync(
    join(dir, "specs-core", "config.json"),
    JSON.stringify(
      {
        testCommand: 'node fake-test.mjs "{filter}"',
        agentCommand: "node fake-agent.mjs",
        maxAttempts: opts.maxAttempts ?? 3,
      },
      null,
      2,
    ),
  );
  const specPath = join(dir, "specs-core", "specs", specName);
  writeFileSync(specPath, SPEC_CONTENT);
  writeFileSync(join(dir, "fake-test.mjs"), FAKE_TEST);
  writeFileSync(join(dir, "fake-agent.mjs"), FAKE_AGENT);
  if (opts.passAfter !== undefined) writeFileSync(join(dir, "pass-after"), String(opts.passAfter));
  if (opts.initiallyPassing) writeFileSync(join(dir, "pass"), "");

  const write = (file: string, content: string | Buffer) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  };
  for (const [file, content] of Object.entries(opts.files ?? {})) write(file, content);
  if (opts.agentEdits) write("agent-edits.json", JSON.stringify(opts.agentEdits));
  if (opts.locked) {
    const locks: Record<string, unknown[]> = {};
    for (const [file, content] of Object.entries(opts.locked)) {
      write(file, content);
      const spec = opts.lockSpecs?.[file] ?? "0002";
      const sha256 = createHash("sha256").update(content).digest("hex");
      (locks[spec] ??= []).push({ test: `${spec}/R1: test in ${file}`, requirements: ["R1"], file, sha256 });
    }
    write("specs-core/locks.json", JSON.stringify(locks, null, 2));
    write("watch.json", JSON.stringify(Object.keys(opts.locked)));
  }

  initRepo(dir, ["test-runs", "test-filters.log", "saw-*.json", "agent-calls", "prompt-*.txt", "agent-args-*.json"]);

  const readCount = (name: string) =>
    existsSync(join(dir, name)) ? Number(readFileSync(join(dir, name), "utf8")) : 0;

  return {
    dir,
    specPath,
    agentCalls: () => readCount("agent-calls"),
    testRuns: () => readCount("test-runs"),
    testFilters: () =>
      existsSync(join(dir, "test-filters.log"))
        ? readFileSync(join(dir, "test-filters.log"), "utf8").split("\n").filter((l) => l.length > 0)
        : [],
    prompt: (n: number) => readFileSync(join(dir, `prompt-${n}.txt`), "utf8"),
    agentInvocation: (n: number) => JSON.parse(readFileSync(join(dir, `agent-args-${n}.json`), "utf8")),
    seenByTests: (n: number, file: string) => {
      const content = JSON.parse(readFileSync(join(dir, `saw-${n}.json`), "utf8"))[file] as string | null;
      return content === null ? undefined : Buffer.from(content, "base64");
    },
  };
}
