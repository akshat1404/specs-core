import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";

/** Relative to the project root, with forward slashes like the paths recorded inside it. */
export const LOCKS_PATH = "specs-core/locks.json";

export interface LockEntry {
  test: string;
  requirements: string[];
  /** The file that holds the test, relative to the project root. */
  file: string;
  /** sha256 of the whole file's contents. */
  sha256: string;
}

/** specs-core/locks.json: approved tests, grouped by spec ID. */
export type Locks = Record<string, LockEntry[]>;

/** The contents to keep for every protected file: the locked files and locks.json itself. Keyed by path. */
export type LockedFiles = Map<string, Buffer>;

export function locksExist(cwd: string): boolean {
  return existsSync(join(cwd, LOCKS_PATH));
}

export function readLocks(cwd: string): Locks {
  if (!locksExist(cwd)) return {};
  try {
    return JSON.parse(readFileSync(join(cwd, LOCKS_PATH), "utf8")) as Locks;
  } catch {
    throw new Error("specs-core/locks.json is not valid JSON.");
  }
}

export function writeLocks(cwd: string, locks: Locks): void {
  writeFileSync(join(cwd, LOCKS_PATH), JSON.stringify(locks, null, 2) + "\n");
}

/** The file's contents, or undefined if there is no readable file at that path. */
function readIfFile(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

function sha256(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export function fingerprint(cwd: string, file: string): string {
  return sha256(readFileSync(join(cwd, file)));
}

/** Read every locked file once, and split them by whether they still match their locks. */
function checkLocks(cwd: string): { files: LockedFiles; changed: string[] } {
  const files: LockedFiles = new Map();
  const changed = new Set<string>();
  for (const entry of Object.values(readLocks(cwd)).flat()) {
    const content = files.get(entry.file) ?? readIfFile(join(cwd, entry.file));
    if (content === undefined || sha256(content) !== entry.sha256) changed.add(entry.file);
    else files.set(entry.file, content);
  }
  return { files, changed: [...changed].sort() };
}

/**
 * Files holding approved tests whose contents changed since they were locked,
 * or that no longer exist. Sorted.
 */
export function findChangedLocks(cwd: string): string[] {
  return checkLocks(cwd).changed;
}

/**
 * Take a copy of every locked file, and of locks.json itself if it exists, to
 * restore from later. Throws if a locked file no longer matches its lock,
 * because the approved contents are then lost.
 */
export function loadLockedFiles(cwd: string): LockedFiles {
  const { files, changed } = checkLocks(cwd);
  if (changed.length > 0) {
    throw new Error(
      `These test files no longer match what was approved: ${changed.join(", ")}. ` +
        `Nothing was run. Put back the approved version of each file, then run again.`,
    );
  }
  if (locksExist(cwd)) files.set(LOCKS_PATH, readFileSync(join(cwd, LOCKS_PATH)));
  return files;
}

/** Put back every protected file that changed or is gone. Returns their paths, sorted. */
export function restoreLockedFiles(cwd: string, files: LockedFiles): string[] {
  const restored: string[] = [];
  for (const [file, approved] of files) {
    const path = join(cwd, file);
    if (readIfFile(path)?.equals(approved)) continue;
    // Remove first: the path may now be a folder, or a link to another file.
    rmSync(path, { recursive: true, force: true });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, approved);
    restored.push(file);
  }
  return restored.sort();
}

/**
 * Claude Code settings that refuse edits to the given files. An `Edit` rule
 * covers all of Claude Code's file-editing tools. Its pattern uses gitignore
 * syntax, and `//` starts an absolute path (`//c/...` for drive C on Windows).
 */
export function denyEditSettings(cwd: string, files: Iterable<string>): { permissions: { deny: string[] } } {
  let root = resolvePath(cwd);
  if (process.platform === "win32") {
    root = root.replaceAll("\\", "/").replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
  }
  const deny = [...files].sort().map((file) => `Edit(/${`${root}/${file}`.replace(/[\\*?[\]]/g, "\\$&")})`);
  return { permissions: { deny } };
}
