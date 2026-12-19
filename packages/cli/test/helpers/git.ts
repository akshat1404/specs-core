import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

/** Run git in a fake project and return what it prints. */
export function git(dir: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function commitAll(dir: string, message: string): void {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}

/**
 * Make a fake project a git repository with everything in it committed.
 * `ignored` lists the files the fake agent and test runner keep their notes in.
 */
export function initRepo(dir: string, ignored: string[]): void {
  git(dir, "init", "-q");
  appendFileSync(join(dir, ".git", "config"), "[user]\n\tname = Test\n\temail = test@example.com\n[commit]\n\tgpgsign = false\n");
  appendFileSync(join(dir, ".git", "info", "exclude"), ignored.join("\n") + "\n");
  commitAll(dir, "Start");
}

/** Subjects of every commit after the first, oldest first. */
export function subjects(dir: string): string[] {
  return git(dir, "log", "--reverse", "--format=%s").split("\n").slice(1);
}

/** The files changed by the commit with this subject, sorted. */
export function filesIn(dir: string, subject: string): string[] {
  const line = git(dir, "log", "--format=%H %s").split("\n").find((l) => l.slice(41) === subject);
  if (!line) throw new Error(`No commit "${subject}"`);
  return git(dir, "show", "--format=", "--name-only", line.slice(0, 40)).split("\n").sort();
}

/** Uncommitted changes as git prints them, e.g. "?? src/a.ts". */
export function uncommitted(dir: string): string[] {
  return git(dir, "status", "--porcelain", "-uall").split("\n").filter((l) => l).map((l) => l.trim());
}
