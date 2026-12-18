import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve as resolvePath } from "node:path";

/** Used when config.json has no `agentCommand`. The prompt is sent on stdin. */
export const DEFAULT_AGENT_COMMAND = "claude -p --permission-mode acceptEdits";

export interface RunConfig {
  testCommand: string;
  maxAttempts: number;
  agentCommand: string;
}

export interface RunOptions {
  /** Project root: the folder that holds specs-core/. */
  cwd: string;
  /** Path to the spec file, absolute or relative to `cwd`. */
  specPath: string;
  onEvent?: (event: RunEvent) => void;
}

/** `attempt` is 0 for the check before the agent is first called. */
export type RunEvent =
  | { type: "tests-start"; attempt: number; maxAttempts: number }
  | { type: "tests-done"; attempt: number; maxAttempts: number; passed: boolean }
  | { type: "agent-start"; attempt: number; maxAttempts: number }
  | { type: "agent-done"; attempt: number; maxAttempts: number; exitCode: number };

export interface RunResult {
  status: "already-passing" | "passed" | "failed";
  specId: string;
  /** How many times the agent was called. */
  attempts: number;
}

export interface CommandResult {
  exitCode: number;
  output: string;
}

export function specIdFromPath(specPath: string): string {
  const match = /^(\d+)-/.exec(basename(specPath));
  if (!match) {
    throw new Error(`Cannot read a spec ID from "${basename(specPath)}". Spec files are named like 0002-my-feature.md.`);
  }
  return match[1]!;
}

export function loadConfig(cwd: string): RunConfig {
  const path = join(cwd, "specs-core", "config.json");
  if (!existsSync(path)) {
    throw new Error(`specs-core/config.json not found in ${cwd}. Run "specs-core init" first.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("specs-core/config.json is not valid JSON.");
  }
  const config = raw as Partial<Record<keyof RunConfig, unknown>>;
  if (typeof config.testCommand !== "string" || !config.testCommand.includes("{filter}")) {
    throw new Error('specs-core/config.json: "testCommand" must be a string containing "{filter}".');
  }
  if (typeof config.maxAttempts !== "number" || !Number.isInteger(config.maxAttempts) || config.maxAttempts < 1) {
    throw new Error('specs-core/config.json: "maxAttempts" must be a whole number of at least 1.');
  }
  if (config.agentCommand !== undefined && typeof config.agentCommand !== "string") {
    throw new Error('specs-core/config.json: "agentCommand" must be a string.');
  }
  return {
    testCommand: config.testCommand,
    maxAttempts: config.maxAttempts,
    agentCommand: config.agentCommand ?? DEFAULT_AGENT_COMMAND,
  };
}

export function buildPrompt(specPath: string, specText: string, lastFailure: string | undefined): string {
  let prompt =
    `Implement the spec below. Work only on what its requirements ask for, and respect its Boundaries and Out of scope sections.\n` +
    `The spec's tests are already written. Do not change them.\n\n` +
    `Spec file: ${specPath}\n\n` +
    `${specText.trimEnd()}\n`;
  if (lastFailure !== undefined) {
    prompt +=
      `\n## What went wrong last time\n\n` +
      `After your last attempt, the spec's tests still failed. This is the test output:\n\n` +
      `${lastFailure.trimEnd()}\n`;
  }
  return prompt;
}

export function runCommand(command: string, cwd: string, stdin?: string): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, shell: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ exitCode: code ?? 1, output }));
    // The child may exit without reading stdin; ignore the resulting pipe error.
    child.stdin.on("error", () => {});
    child.stdin.end(stdin ?? "");
  });
}

/**
 * Run the loop for one spec: check its tests, then call the agent and re-run
 * the tests until they pass or `maxAttempts` is reached. Pass or fail is
 * decided only by the test command's exit code.
 */
export async function runSpec(options: RunOptions): Promise<RunResult> {
  const { cwd, onEvent = () => {} } = options;
  const specId = specIdFromPath(options.specPath);
  const config = loadConfig(cwd);
  const specPath = options.specPath;
  const specText = readFileSync(resolvePath(cwd, specPath), "utf8");
  const testCommand = config.testCommand.replaceAll("{filter}", `${specId}/`);
  const { maxAttempts } = config;

  const runTests = async (attempt: number): Promise<CommandResult> => {
    onEvent({ type: "tests-start", attempt, maxAttempts });
    const result = await runCommand(testCommand, cwd);
    onEvent({ type: "tests-done", attempt, maxAttempts, passed: result.exitCode === 0 });
    return result;
  };

  const initial = await runTests(0);
  if (initial.exitCode === 0) {
    return { status: "already-passing", specId, attempts: 0 };
  }

  let lastFailure: string | undefined;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    onEvent({ type: "agent-start", attempt, maxAttempts });
    const agent = await runCommand(config.agentCommand, cwd, buildPrompt(specPath, specText, lastFailure));
    onEvent({ type: "agent-done", attempt, maxAttempts, exitCode: agent.exitCode });

    const tests = await runTests(attempt);
    if (tests.exitCode === 0) {
      return { status: "passed", specId, attempts: attempt };
    }
    lastFailure = tests.output;
  }
  return { status: "failed", specId, attempts: maxAttempts };
}
