import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve as resolvePath, sep } from "node:path";
import { loadConfig, runCommand, specIdFromPath } from "./loop.js";

/** The instructions sent to the agent. Kept as a separate file so they can be improved without touching code. */
const TEMPLATE_URL = new URL("../prompts/write-tests.md", import.meta.url);

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set(["node_modules", ".git"]);
const LOCKS_PATH = join("specs-core", "locks.json");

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
  file: string;
  reason: string;
  /** Whether specs-core deleted the file. Files that existed before the agent ran are never deleted. */
  removed: boolean;
}

export interface PreparedTests {
  specId: string;
  requirements: Requirement[];
  /** Tests that fail before the feature exists, to be shown for approval. Sorted by file. */
  candidates: CandidateTest[];
  /** Tests that already passed. Their files were removed. */
  alreadyPassing: CandidateTest[];
  problems: TestProblem[];
  /** Requirement IDs with no candidate and no earlier approved test. */
  missing: string[];
}

export type TestsEvent =
  | { type: "agent-start" }
  | { type: "agent-done"; exitCode: number }
  | { type: "check-start"; count: number };

export interface PrepareTestsOptions {
  /** Project root: the folder that holds specs-core/. */
  cwd: string;
  /** Path to the spec file, absolute or relative to `cwd`. */
  specPath: string;
  onEvent?: (event: TestsEvent) => void;
}

export interface LockEntry {
  spec: string;
  test: string;
  requirements: string[];
  sha256: string;
}

/** specs-core/locks.json: approved test files, keyed by path relative to the project root. */
export type Locks = Record<string, LockEntry>;

export interface ApplyDecisionsOptions {
  cwd: string;
  prepared: PreparedTests;
  /** Files of the candidates the user approved. Every other candidate is rejected. */
  approvedFiles: string[];
}

export interface DecisionsResult {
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

export function readLocks(cwd: string): Locks {
  const path = join(cwd, LOCKS_PATH);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Locks;
  } catch {
    throw new Error("specs-core/locks.json is not valid JSON.");
  }
}

function writeLocks(cwd: string, locks: Locks): void {
  writeFileSync(join(cwd, LOCKS_PATH), JSON.stringify(locks, null, 2) + "\n");
}

function fingerprint(cwd: string, file: string): string {
  return createHash("sha256").update(readFileSync(join(cwd, file))).digest("hex");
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

function lockedRequirements(locks: Locks, specId: string): Set<string> {
  const covered = new Set<string>();
  for (const entry of Object.values(locks)) {
    if (entry.spec === specId) for (const id of entry.requirements) covered.add(id);
  }
  return covered;
}

function missingRequirements(requirements: Requirement[], covered: Set<string>): string[] {
  return requirements.filter((r) => !covered.has(r.id)).map((r) => r.id);
}

export function buildTestWritingPrompt(values: {
  specId: string;
  specPath: string;
  specText: string;
  claudeMd: string | undefined;
  approvedTests: string[];
}): string {
  const template = readFileSync(TEMPLATE_URL, "utf8");
  const replacements: Record<string, string> = {
    SPEC_ID: values.specId,
    SPEC_PATH: values.specPath,
    SPEC_TEXT: values.specText.trimEnd(),
    CLAUDE_MD: values.claudeMd === undefined ? "(This project has no CLAUDE.md.)" : values.claudeMd.trimEnd(),
    APPROVED_TESTS: values.approvedTests.length === 0 ? "(none)" : values.approvedTests.map((t) => `- ${t}`).join("\n"),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => replacements[key] ?? whole);
}

/**
 * Ask the agent to write the spec's tests, then check what it wrote: every
 * test must sit alone in a new file, name only requirements the spec has, and
 * fail before the feature exists. Tests that break these rules, or already
 * pass, are not returned as candidates; files the agent created for them are
 * removed. Pre-existing files are never removed.
 */
export async function prepareTests(options: PrepareTestsOptions): Promise<PreparedTests> {
  const { cwd, specPath, onEvent = () => {} } = options;
  const specId = specIdFromPath(specPath);
  const config = loadConfig(cwd);
  const specText = readFileSync(resolvePath(cwd, specPath), "utf8");
  const requirements = parseRequirements(specText);
  if (requirements.length === 0) {
    throw new Error(`The spec has no requirements. Add lines like "- R1: ..." under a "## Requirements" heading.`);
  }
  const claudeMdPath = join(cwd, "CLAUDE.md");
  const claudeMd = existsSync(claudeMdPath) ? readFileSync(claudeMdPath, "utf8") : undefined;
  const locks = readLocks(cwd);
  const approvedTests = Object.entries(locks)
    .filter(([, entry]) => entry.spec === specId)
    .map(([file, entry]) => `${entry.test} (${file})`);

  const before = new Set(listFiles(cwd));

  onEvent({ type: "agent-start" });
  const prompt = buildTestWritingPrompt({ specId, specPath, specText, claudeMd, approvedTests });
  const agent = await runCommand(config.agentCommand, cwd, prompt);
  onEvent({ type: "agent-done", exitCode: agent.exitCode });

  const known = new Set(requirements.map((r) => r.id));
  const found: CandidateTest[] = [];
  const problems: TestProblem[] = [];
  const reject = (file: string, reason: string) => {
    rmSync(join(cwd, file), { force: true });
    problems.push({ file, reason, removed: true });
  };

  for (const file of listFiles(cwd).sort()) {
    if (!TEST_FILE.test(file) || locks[file] !== undefined) continue;
    const tests = findTests(readFileSync(join(cwd, file), "utf8"), specId);
    if (tests.length === 0) continue;
    if (before.has(file)) {
      problems.push({
        file,
        reason: `It has tests for spec ${specId} but is not a new file, so they cannot be approved or removed one by one.`,
        removed: false,
      });
      continue;
    }
    if (tests.length > 1) {
      reject(file, `It holds ${tests.length} tests of spec ${specId}. Each file must hold exactly one test.`);
      continue;
    }
    const test = tests[0]!;
    const unknown = test.requirements.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      reject(file, `"${test.name}" names ${unknown.join(", ")}, which the spec does not have.`);
      continue;
    }
    found.push({ ...test, file });
  }

  onEvent({ type: "check-start", count: found.length });
  const candidates: CandidateTest[] = [];
  const alreadyPassing: CandidateTest[] = [];
  for (const test of found) {
    const command = config.testCommand.replaceAll("{filter}", escapeRegExp(test.name));
    const result = await runCommand(command, cwd);
    if (result.exitCode === 0) {
      rmSync(join(cwd, test.file), { force: true });
      alreadyPassing.push(test);
    } else {
      candidates.push(test);
    }
  }

  const covered = lockedRequirements(locks, specId);
  for (const test of candidates) for (const id of test.requirements) covered.add(id);

  return { specId, requirements, candidates, alreadyPassing, problems, missing: missingRequirements(requirements, covered) };
}

/**
 * Keep approved tests and record their fingerprints in specs-core/locks.json.
 * Delete the files of rejected tests.
 */
export function applyDecisions(options: ApplyDecisionsOptions): DecisionsResult {
  const { cwd, prepared } = options;
  const approvedFiles = new Set(options.approvedFiles);
  const locks = readLocks(cwd);
  const approved: CandidateTest[] = [];
  const rejected: CandidateTest[] = [];

  for (const test of prepared.candidates) {
    if (approvedFiles.has(test.file)) {
      locks[test.file] = {
        spec: prepared.specId,
        test: test.name,
        requirements: test.requirements,
        sha256: fingerprint(cwd, test.file),
      };
      approved.push(test);
    } else {
      rmSync(join(cwd, test.file), { force: true });
      rejected.push(test);
    }
  }

  if (approved.length > 0 || existsSync(join(cwd, LOCKS_PATH))) writeLocks(cwd, locks);

  const covered = lockedRequirements(locks, prepared.specId);
  return { approved, rejected, missing: missingRequirements(prepared.requirements, covered) };
}
