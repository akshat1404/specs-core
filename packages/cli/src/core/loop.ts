import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve as resolvePath } from "node:path";
import { denyEditSettings, loadLockedFiles, restoreLockedFiles, type LockedFiles } from "./locks.js";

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
  /** Called with the exit code and output of each agent call. */
  onAgentResult?: (result: CommandResult) => void;
  /** Called with the exit code and output of each test run. */
  onTestResult?: (result: CommandResult) => void;
}

/** `attempt` is 0 for the check before the agent is first called. */
export type RunEvent =
  | { type: "tests-start"; attempt: number; maxAttempts: number }
  | { type: "tests-done"; attempt: number; maxAttempts: number; passed: boolean }
  /** The agent changed or deleted these files: approved test files, or locks.json. They were put back. */
  | { type: "locks-restored"; attempt: number; maxAttempts: number; files: string[] }
  | { type: "agent-start"; attempt: number; maxAttempts: number }
  | { type: "agent-done"; attempt: number; maxAttempts: number; exitCode: number };

export interface RunResult {
  status: "already-passing" | "passed" | "failed";
  specId: string;
  /** How many times the agent was called. */
  attempts: number;
  /** After how many attempts approved test files or locks.json had to be put back. Absent if the project has no locks.json. */
  timesRestored?: number;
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

export function buildPrompt(
  specPath: string,
  specText: string,
  lastFailure: string | undefined,
  restoredFiles: string[] = [],
): string {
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
  if (restoredFiles.length > 0) {
    prompt +=
      `\n## Your changes to approved tests were undone\n\n` +
      `In your last attempt you changed or deleted these files. They hold tests the user approved, or the record of them (specs-core/locks.json), so your changes to them were undone. ` +
      `Do not change them again. Make the tests pass by changing the implementation:\n\n` +
      `${restoredFiles.map((file) => `- ${file}`).join("\n")}\n`;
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
 * Run `use` with an agent command that refuses edits to the protected files. The
 * rules go in a temporary settings file rather than on the command line, so
 * unusual file names and long lists are safe.
 */
async function withLockedAgent<T>(
  agentCommand: string,
  cwd: string,
  locked: LockedFiles,
  use: (agentCommand: string) => Promise<T>,
): Promise<T> {
  if (locked.size === 0) return use(agentCommand);
  const dir = mkdtempSync(join(tmpdir(), "specs-core-settings-"));
  try {
    const path = join(dir, "settings.json");
    writeFileSync(path, JSON.stringify(denyEditSettings(cwd, locked.keys()), null, 2));
    return await use(`${agentCommand} --settings "${path}"`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Run the loop for one spec: check its tests, then call the agent and re-run
 * the tests until they pass or `maxAttempts` is reached. Pass or fail is
 * decided only by the test command's exit code. Files holding approved tests,
 * and locks.json, are put back after every attempt, before the tests run.
 */
export async function runSpec(options: RunOptions): Promise<RunResult> {
  const { cwd, onEvent = () => {} } = options;
  const specId = specIdFromPath(options.specPath);
  const config = loadConfig(cwd);
  const specPath = options.specPath;
  const specText = readFileSync(resolvePath(cwd, specPath), "utf8");
  const testCommand = config.testCommand.replaceAll("{filter}", `${specId}/`);
  const { maxAttempts } = config;

  const locked = loadLockedFiles(cwd);
  let timesRestored = 0;
  const finish = (status: RunResult["status"], attempts: number): RunResult => ({
    status,
    specId,
    attempts,
    ...(locked.size > 0 ? { timesRestored } : {}),
  });

  const runTests = async (attempt: number): Promise<CommandResult> => {
    onEvent({ type: "tests-start", attempt, maxAttempts });
    const result = await runCommand(testCommand, cwd);
    options.onTestResult?.(result);
    onEvent({ type: "tests-done", attempt, maxAttempts, passed: result.exitCode === 0 });
    return result;
  };

  const initial = await runTests(0);
  if (initial.exitCode === 0) {
    return finish("already-passing", 0);
  }

  return withLockedAgent(config.agentCommand, cwd, locked, async (agentCommand) => {
    let lastFailure: string | undefined;
    let restored: string[] = [];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      onEvent({ type: "agent-start", attempt, maxAttempts });
      const agent = await runCommand(agentCommand, cwd, buildPrompt(specPath, specText, lastFailure, restored));
      options.onAgentResult?.(agent);
      onEvent({ type: "agent-done", attempt, maxAttempts, exitCode: agent.exitCode });

      restored = restoreLockedFiles(cwd, locked);
      if (restored.length > 0) {
        timesRestored++;
        onEvent({ type: "locks-restored", attempt, maxAttempts, files: restored });
      }

      const tests = await runTests(attempt);
      if (tests.exitCode === 0) return finish("passed", attempt);
      lastFailure = tests.output;
    }
    return finish("failed", maxAttempts);
  });
}
