import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, relative, resolve as resolvePath, sep } from "node:path";
import { changedFiles, commitFiles, commitsStartingWith, filesInCommit, type Commit } from "./git.js";
import { LOCKS_PATH, readLocks } from "./locks.js";
import { specIdFromPath, type RunResult } from "./loop.js";
import { isTestFile, parseRequirements, runSpecTests, type DecisionsResult, type PreparedTests } from "./tests.js";

/** The heading marks the section as the tool's own, so a section the user wrote is never replaced. */
const RESULT_HEADING = "## Result (written by the tool, verified)";
const RECORD_RESULT = "record the result";

export interface RecordOptions {
  /** Project root: the folder that holds specs-core/. */
  cwd: string;
  /** Path to the spec file, absolute or relative to `cwd`. */
  specPath: string;
  /** Called after each commit. */
  onCommit?: (commit: Commit) => void;
}

/** Every commit message starts with this, e.g. `0005-sample: `. It is also how a spec's commits are found again. */
function messagePrefix(specPath: string): string {
  return `${basename(specPath, ".md")}: `;
}

/** The spec's path as git reports it. */
function specFile({ cwd, specPath }: RecordOptions): string {
  return relative(cwd, resolvePath(cwd, specPath)).split(sep).join("/");
}

async function commit(options: RecordOptions, files: string[], what: string): Promise<void> {
  const made = await commitFiles(options.cwd, files, messagePrefix(options.specPath) + what);
  if (made) options.onCommit?.(made);
}

/** Throws, naming the files, if the project has uncommitted changes other than the spec itself. */
export async function requireCleanProject(options: RecordOptions): Promise<void> {
  const spec = specFile(options);
  const files = (await changedFiles(options.cwd)).filter((file) => file !== spec);
  if (files.length === 0) return;
  throw new Error(
    `The project has uncommitted changes: ${files.join(", ")}. Nothing was run. Commit or discard them, then run again.`,
  );
}

/** Commit the spec file if it is new or has changed. */
export async function commitSpec(options: RecordOptions): Promise<void> {
  const spec = specFile(options);
  if (!existsSync(resolvePath(options.cwd, spec))) throw new Error(`Spec file not found: ${options.specPath}`);
  const files = (await changedFiles(options.cwd)).filter((file) => file === spec);
  await commit(options, files, "write the spec");
}

/**
 * Commit the approved tests and their locks on their own. Anything else the
 * agent wrote with them, such as a test helper, follows in a second commit, so
 * the next run starts clean. Files that hold only tests that were not approved
 * are left alone.
 */
export async function commitTests(
  options: RecordOptions & { prepared: PreparedTests; decisions: DecisionsResult },
): Promise<void> {
  const { cwd, prepared, decisions } = options;
  if (decisions.approved.length === 0) return;
  const approved = new Set(decisions.approved.map((test) => test.file));
  const unapproved = new Set([...prepared.stillPresent, ...decisions.stillPresent].map((test) => test.file));
  const spec = specFile(options);
  const files = (await changedFiles(cwd)).filter((file) => file !== spec && (approved.has(file) || !unapproved.has(file)));
  const isTest = (file: string) => file === LOCKS_PATH || approved.has(file) || isTestFile(file);
  await commit(options, files.filter(isTest), "add the approved tests");
  await commit(options, files.filter((file) => !isTest(file)), "add files written with the tests");
}

/**
 * Finish a run of the loop. If it passed, commit the code, then add the Result
 * section to the spec and commit that. If it failed, only write the section.
 */
export async function finishRun(options: RecordOptions & { result: RunResult }): Promise<void> {
  const { cwd, specPath, result } = options;
  const spec = specFile(options);
  const passed = result.status !== "failed";
  if (passed) {
    await commit(options, (await changedFiles(cwd)).filter((file) => file !== spec), "make the tests pass");
  }

  const path = resolvePath(cwd, specPath);
  const before = readFileSync(path, "utf8");
  const after = withResult(before, await describeResult(options, before, passed));
  if (after !== before) writeFileSync(path, after);
  if (passed) await commit(options, (await changedFiles(cwd)).filter((file) => file === spec), RECORD_RESULT);
}

async function describeResult(options: RecordOptions, specText: string, passed: boolean): Promise<string[]> {
  const { cwd, specPath } = options;
  const spec = specFile(options);
  const prefix = messagePrefix(specPath);
  // A Result cannot hold the ID of the commit that adds it, so those commits are never listed.
  const commits = (await commitsStartingWith(cwd, prefix)).filter((c) => c.message !== prefix + RECORD_RESULT);
  const committed = new Set<string>();
  for (const { id } of commits) for (const file of await filesInCommit(cwd, id)) committed.add(file);
  committed.delete(spec);
  const uncommitted = (await changedFiles(cwd)).filter((file) => file !== spec);

  const lines = [
    `- Commits: ${commits.map((c) => c.id).join(", ") || "none"}`,
    `- Files changed: ${[...committed].sort().join(", ") || "none"}`,
  ];
  if (uncommitted.length > 0) lines.push(`- Files changed but not committed: ${uncommitted.join(", ")}`);
  const requirements = await describeRequirements(cwd, specIdFromPath(specPath), specText, passed);
  if (requirements) lines.push(`- ${requirements}`);
  return lines;
}

/** For example `R1 ✅  R2 ❌`. After a pass every test is known to pass. Otherwise each test is run on its own. */
async function describeRequirements(cwd: string, specId: string, specText: string, passed: boolean): Promise<string> {
  const locked = (readLocks(cwd)[specId] ?? []).map(({ test, requirements }) => ({ name: test, requirements }));
  const tests = await runSpecTests(cwd, specId, locked, passed);
  return parseRequirements(specText)
    .map(({ id }) => {
      const results = tests.filter((test) => test.requirements.includes(id));
      if (results.length === 0) return `${id} ❌ (no test)`;
      return `${id} ${results.every((test) => test.passed) ? "✅" : "❌"}`;
    })
    .join("  ");
}

/** The spec with its Result section replaced, or added at the end. Keeps the file's line endings. */
function withResult(specText: string, lines: string[]): string {
  const text = specText.replaceAll("\r\n", "\n");
  const section = `${RESULT_HEADING}\n\n${lines.join("\n")}\n`;
  const start = `\n${text}`.indexOf(`\n${RESULT_HEADING}\n`);
  let updated: string;
  if (start < 0) {
    updated = `${text.trimEnd()}\n\n${section}`;
  } else {
    const next = text.indexOf("\n## ", start + RESULT_HEADING.length);
    updated = text.slice(0, start) + section + (next < 0 ? "" : text.slice(next));
  }
  return specText.includes("\r\n") ? updated.replaceAll("\n", "\r\n") : updated;
}
