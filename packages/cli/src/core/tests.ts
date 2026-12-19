import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve as resolvePath, sep } from "node:path";
import { fingerprint, locksExist, readLocks, writeLocks, type Locks } from "./locks.js";
import { loadConfig, runCommand, specIdFromPath, type CommandResult } from "./loop.js";

/** The instructions sent to the agent. Kept as separate files so they can be improved without touching code. */
const WRITE_TEMPLATE_URL = new URL("../prompts/write-tests.md", import.meta.url);
const REMOVE_TEMPLATE_URL = new URL("../prompts/remove-tests.md", import.meta.url);

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set(["node_modules", ".git"]);

export interface Requirement {
  id: string;
  text: string;
}

export interface CandidateTest {
  /** Full test name, e.g. `0003/R1,R2: description`. */
  name: string;
  /** The plain-English part of the name, after the requirement IDs. */
  description: string;
  /** Requirement IDs the test names, in the order written. */
  requirements: string[];
  /** Path relative to the project root, with forward slashes. */
  file: string;
}

export interface TestProblem {
  /** Full test name. */
  name: string;
  file: string;
  reason: string;
}

/** The outcome of asking the agent to remove tests. */
export interface RemovalResult {
  /** Tests asked to be removed whose name still matches a test, with the file it is in now. */
  stillPresent: CandidateTest[];
  /** Test files put back as they were, because the agent changed or removed tests it was not asked to remove. */
  restored: string[];
}

export interface PreparedTests extends RemovalResult {
  specId: string;
  requirements: Requirement[];
  /** Tests that fail before the feature exists, to be shown for approval. Sorted by file, then by position. */
  candidates: CandidateTest[];
  /** Tests that already passed. The agent was asked to remove them. */
  alreadyPassing: CandidateTest[];
  /** Tests that broke a rule. The agent was asked to remove them. */
  problems: TestProblem[];
  /** Requirement IDs with no candidate and no earlier approved test. */
  missing: string[];
}

export type TestsEvent =
  | { type: "agent-start" }
  | { type: "agent-done"; exitCode: number }
  | { type: "check-start"; count: number }
  | { type: "remove-start"; count: number };

export interface PrepareTestsOptions {
  /** Project root: the folder that holds specs-core/. */
  cwd: string;
  /** Path to the spec file, absolute or relative to `cwd`. */
  specPath: string;
  onEvent?: (event: TestsEvent) => void;
  /** Called with the exit code and output of each agent call: writing the tests, then any removal. Throwing stops the work. */
  onAgentResult?: (result: CommandResult) => void;
}

export interface ApplyDecisionsOptions {
  cwd: string;
  prepared: PreparedTests;
  /** Names of the candidates the user approved. Every other candidate is rejected. */
  approvedTests: string[];
  /** Called with the exit code and output of the agent call that removes rejected tests. */
  onAgentResult?: (result: CommandResult) => void;
}

export interface DecisionsResult extends RemovalResult {
  approved: CandidateTest[];
  rejected: CandidateTest[];
  /** Requirement IDs with no approved test after the decisions. */
  missing: string[];
}

/** Read `- R1: text` (or older `- AC1: text`) lines from the spec's Requirements section. */
export function parseRequirements(specText: string): Requirement[] {
  const section = /^##\s+Requirements\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(specText);
  if (!section) return [];
  const requirements: Requirement[] = [];
  for (const match of section[1]!.matchAll(/^\s*[-*]\s+((?:R|AC)\d+):\s*(.+?)\s*$/gm)) {
    requirements.push({ id: match[1]!, text: match[2]! });
  }
  return requirements;
}

/** Like parseRequirements, but throws if there are none. */
export function readRequirements(specText: string): Requirement[] {
  const requirements = parseRequirements(specText);
  if (requirements.length === 0) {
    throw new Error(`The spec has no requirements. Add lines like "- R1: ..." under a "## Requirements" heading.`);
  }
  return requirements;
}

export function describeMissing(missing: string[], requirements: Requirement[]): string {
  const text = new Map(requirements.map((r) => [r.id, r.text]));
  return `Missing tests for: ${missing.map((id) => `${id} (${text.get(id)})`).join(", ")}`;
}

/** All files under `cwd`, as forward-slash paths relative to it, skipping node_modules, .git and the top-level specs-core/. */
function listFiles(cwd: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(cwd, full).split(sep).join("/");
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && rel !== "specs-core") walk(full);
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }
  };
  walk(cwd);
  return files;
}

export function isTestFile(file: string): boolean {
  return TEST_FILE.test(file);
}

/** The contents of every test file, keyed by path. */
export function snapshotTestFiles(cwd: string): Map<string, string> {
  const snapshot = new Map<string, string>();
  for (const file of listFiles(cwd)) {
    if (TEST_FILE.test(file)) snapshot.set(file, readFileSync(join(cwd, file), "utf8"));
  }
  return snapshot;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface FoundTest {
  name: string;
  description: string;
  requirements: string[];
}

/** Find quoted test names of the form `<specId>/R1,R2: description` in a source file. */
function findTests(source: string, specId: string): FoundTest[] {
  const pattern = new RegExp(
    `(["'\`])(${escapeRegExp(specId)}\\/((?:R|AC)\\d+(?:\\s*,\\s*(?:R|AC)\\d+)*):\\s*((?:(?!\\1)[^\\n])+))\\1`,
    "g",
  );
  return [...source.matchAll(pattern)].map((m) => ({
    name: m[2]!,
    requirements: m[3]!.split(",").map((id) => id.trim()),
    description: m[4]!.trim(),
  }));
}

/** Find every spec test in the project's test files, in file order, then position. */
function findAllTests(cwd: string, specId: string): CandidateTest[] {
  const all: CandidateTest[] = [];
  for (const file of listFiles(cwd).sort()) {
    if (!TEST_FILE.test(file)) continue;
    for (const test of findTests(readFileSync(join(cwd, file), "utf8"), specId)) all.push({ ...test, file });
  }
  return all;
}

/**
 * Put every file holding this spec's tests back to how it was in `before`, or
 * delete it if it is new. For tests nobody got to approve.
 */
export function discardTests(cwd: string, specId: string, before: Map<string, string>): void {
  for (const file of new Set(findAllTests(cwd, specId).map((t) => t.file))) {
    const was = before.get(file);
    if (was === undefined) rmSync(join(cwd, file), { force: true });
    else if (was !== readFileSync(join(cwd, file), "utf8")) writeFileSync(join(cwd, file), was);
  }
}

/** Index just past the `)` that closes the `(` at `open`, skipping strings and comments. */
function closingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i]!;
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < source.length && source[i] !== c; i++) if (source[i] === "\\") i++;
    } else if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 1;
    } else if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return source.length;
}

/** The full source of every `it(...)` / `test(...)` call in a file, with its name. */
function testBlocks(source: string): { name: string; text: string }[] {
  const pattern = /\b(?:it|test)(?:\.\w+)*\s*(\()\s*(["'`])((?:\\.|(?!\2)[^\\\n])*)\2/g;
  const blocks: { name: string; text: string }[] = [];
  for (const m of source.matchAll(pattern)) {
    const open = m.index! + m[0].indexOf("(");
    blocks.push({ name: m[3]!, text: source.slice(m.index!, closingParen(source, open)) });
  }
  return blocks;
}

/** Whether every test not named in `removed` is in `after` exactly as in `before`, and no test was added. */
function sameOtherTests(before: string, after: string, removed: Set<string>): boolean {
  const others = (source: string) =>
    testBlocks(source)
      .filter((b) => !removed.has(b.name))
      .map((b) => `${b.name}\u0000${b.text}`)
      .sort();
  const a = others(before);
  const b = others(after);
  return a.length === b.length && a.every((text, i) => text === b[i]);
}

function lockedRequirements(locks: Locks, specId: string): Set<string> {
  const covered = new Set<string>();
  for (const entry of locks[specId] ?? []) for (const id of entry.requirements) covered.add(id);
  return covered;
}

function missingRequirements(requirements: Requirement[], covered: Set<string>): string[] {
  return requirements.filter((r) => !covered.has(r.id)).map((r) => r.id);
}

function renderTemplate(url: URL, replacements: Record<string, string>): string {
  const template = readFileSync(url, "utf8");
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => replacements[key] ?? whole);
}

export function buildTestWritingPrompt(values: {
  specId: string;
  specPath: string;
  specText: string;
  claudeMd: string | undefined;
  approvedTests: string[];
}): string {
  return renderTemplate(WRITE_TEMPLATE_URL, {
    SPEC_ID: values.specId,
    SPEC_PATH: values.specPath,
    SPEC_TEXT: values.specText.trimEnd(),
    CLAUDE_MD: values.claudeMd === undefined ? "(This project has no CLAUDE.md.)" : values.claudeMd.trimEnd(),
    APPROVED_TESTS: values.approvedTests.length === 0 ? "(none)" : values.approvedTests.map((t) => `- ${t}`).join("\n"),
  });
}

export function buildTestRemovalPrompt(tests: CandidateTest[]): string {
  return renderTemplate(REMOVE_TEMPLATE_URL, {
    TESTS: tests.map((t) => `- \`${t.name}\` in \`${t.file}\``).join("\n"),
  });
}

/**
 * Ask the agent to remove the given tests, then check its work. A test file
 * whose other tests changed, or that the agent changed without holding any of
 * the given tests, is put back as it was. Then every given test whose name
 * still matches a test is reported.
 */
async function removeTests(
  cwd: string,
  agentCommand: string,
  specId: string,
  tests: CandidateTest[],
  onAgentResult?: (result: CommandResult) => void,
): Promise<RemovalResult> {
  if (tests.length === 0) return { stillPresent: [], restored: [] };
  const names = new Set(tests.map((t) => t.name));
  const holding = new Set(tests.map((t) => t.file));
  const before = snapshotTestFiles(cwd);

  const agent = await runCommand(agentCommand, cwd, buildTestRemovalPrompt(tests));
  onAgentResult?.(agent);

  const after = snapshotTestFiles(cwd);
  const restored: string[] = [];
  for (const file of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const was = before.get(file);
    const now = after.get(file);
    if (was === now) continue;
    const allowed = was !== undefined && holding.has(file) && sameOtherTests(was, now ?? "", names);
    if (allowed) continue;
    if (was === undefined) rmSync(join(cwd, file), { force: true });
    else writeFileSync(join(cwd, file), was);
    restored.push(file);
  }

  const stillPresent = findAllTests(cwd, specId).filter((t) => names.has(t.name));
  return { stillPresent, restored };
}

/** The test command for one test, by its full name. */
function singleTestCommand(testCommand: string, name: string): string {
  return testCommand.replaceAll("{filter}", escapeRegExp(name));
}

/**
 * Every test of the spec, found in the project or listed in `known`, and
 * whether it passes. Each one is run on its own, unless `allPass` says they
 * were just seen to pass together.
 */
export async function runSpecTests(
  cwd: string,
  specId: string,
  known: { name: string; requirements: string[] }[],
  allPass: boolean,
): Promise<{ requirements: string[]; passed: boolean }[]> {
  const { testCommand } = loadConfig(cwd);
  const tests = new Map([...findAllTests(cwd, specId), ...known].map((t) => [t.name, t.requirements]));
  const results: { requirements: string[]; passed: boolean }[] = [];
  for (const [name, requirements] of tests) {
    const passed = allPass || (await runCommand(singleTestCommand(testCommand, name), cwd)).exitCode === 0;
    results.push({ requirements, passed });
  }
  return results;
}

/**
 * Ask the agent to write the spec's tests, then check what it wrote: every
 * test must name only requirements the spec has, and fail before the feature
 * exists. Tests may sit anywhere, several to a file. Tests that break a rule
 * or already pass are not returned as candidates; the agent is asked to remove
 * them, and its removal is checked like a rejection.
 */
export async function prepareTests(options: PrepareTestsOptions): Promise<PreparedTests> {
  const { cwd, specPath, onEvent = () => {} } = options;
  const specId = specIdFromPath(specPath);
  const config = loadConfig(cwd);
  const specText = readFileSync(resolvePath(cwd, specPath), "utf8");
  const requirements = readRequirements(specText);
  const claudeMdPath = join(cwd, "CLAUDE.md");
  const claudeMd = existsSync(claudeMdPath) ? readFileSync(claudeMdPath, "utf8") : undefined;
  const locks = readLocks(cwd);
  const locked = locks[specId] ?? [];
  const approvedTests = locked.map((entry) => `${entry.test} (${entry.file})`);

  onEvent({ type: "agent-start" });
  const prompt = buildTestWritingPrompt({ specId, specPath, specText, claudeMd, approvedTests });
  const agent = await runCommand(config.agentCommand, cwd, prompt);
  options.onAgentResult?.(agent);
  onEvent({ type: "agent-done", exitCode: agent.exitCode });

  const known = new Set(requirements.map((r) => r.id));
  const lockedNames = new Set(locked.map((entry) => entry.test));
  const seen = new Set<string>();
  const found: CandidateTest[] = [];
  const problems: TestProblem[] = [];
  const toRemove: CandidateTest[] = [];

  for (const test of findAllTests(cwd, specId)) {
    if (lockedNames.has(test.name) || seen.has(test.name)) continue;
    seen.add(test.name);
    const unknown = test.requirements.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      problems.push({
        name: test.name,
        file: test.file,
        reason: `It names ${unknown.join(", ")}, which the spec does not have.`,
      });
      toRemove.push(test);
      continue;
    }
    found.push(test);
  }

  onEvent({ type: "check-start", count: found.length });
  const candidates: CandidateTest[] = [];
  const alreadyPassing: CandidateTest[] = [];
  for (const test of found) {
    const result = await runCommand(singleTestCommand(config.testCommand, test.name), cwd);
    if (result.exitCode === 0) {
      alreadyPassing.push(test);
      toRemove.push(test);
    } else {
      candidates.push(test);
    }
  }

  if (toRemove.length > 0) onEvent({ type: "remove-start", count: toRemove.length });
  const removal = await removeTests(cwd, config.agentCommand, specId, toRemove, options.onAgentResult);

  const covered = lockedRequirements(locks, specId);
  for (const test of candidates) for (const id of test.requirements) covered.add(id);

  return {
    specId,
    requirements,
    candidates,
    alreadyPassing,
    problems,
    ...removal,
    missing: missingRequirements(requirements, covered),
  };
}

/**
 * Ask the agent to remove the rejected tests and check that it did. Record
 * every approved test in specs-core/locks.json with the fingerprint of the
 * file that holds it. Locks of earlier specs on files this run changed take
 * the new fingerprint too.
 */
export async function applyDecisions(options: ApplyDecisionsOptions): Promise<DecisionsResult> {
  const { cwd, prepared } = options;
  const config = loadConfig(cwd);
  const approvedNames = new Set(options.approvedTests);
  const approved = prepared.candidates.filter((t) => approvedNames.has(t.name));
  const rejected = prepared.candidates.filter((t) => !approvedNames.has(t.name));

  const removal = await removeTests(cwd, config.agentCommand, prepared.specId, rejected, options.onAgentResult);

  const locks = readLocks(cwd);
  if (approved.length > 0) {
    locks[prepared.specId] = [
      ...(locks[prepared.specId] ?? []),
      ...approved.map((t) => ({ test: t.name, requirements: t.requirements, file: t.file, sha256: "" })),
    ];
  }
  const touched = new Set(
    [...prepared.candidates, ...prepared.alreadyPassing, ...prepared.problems].map((t) => t.file),
  );
  for (const entries of Object.values(locks)) {
    for (const entry of entries) {
      if (touched.has(entry.file) && existsSync(join(cwd, entry.file))) entry.sha256 = fingerprint(cwd, entry.file);
    }
  }

  if (approved.length > 0 || locksExist(cwd)) writeLocks(cwd, locks);

  const covered = lockedRequirements(locks, prepared.specId);
  return { approved, rejected, ...removal, missing: missingRequirements(prepared.requirements, covered) };
}
