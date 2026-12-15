import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A fake test runner. It records the filter it was given, then passes only
// once a `pass` file exists. On failure it prints a marker naming the run.
const FAKE_TEST = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const n = existsSync("test-runs") ? Number(readFileSync("test-runs", "utf8")) + 1 : 1;
writeFileSync("test-runs", String(n));
appendFileSync("test-filters.log", process.argv[2] + "\\n");
if (existsSync("pass")) {
  console.log("all tests passed");
  process.exit(0);
}
console.log("FAIL-MARKER test run " + n);
process.exit(1);
`;

// A fake agent. It saves each prompt it receives on stdin, and creates the
// `pass` file once it has been called `pass-after` times.
const FAKE_AGENT = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;
const n = existsSync("agent-calls") ? Number(readFileSync("agent-calls", "utf8")) + 1 : 1;
writeFileSync("agent-calls", String(n));
writeFileSync("prompt-" + n + ".txt", prompt);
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
}

export interface FakeProject {
  dir: string;
  specPath: string;
  agentCalls(): number;
  testRuns(): number;
  testFilters(): string[];
  prompt(n: number): string;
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
  };
}
