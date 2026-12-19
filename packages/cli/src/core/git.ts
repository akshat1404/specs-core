import { spawn } from "node:child_process";

export interface Commit {
  /** Short commit ID. */
  id: string;
  /** First line of the commit message. */
  message: string;
}

/** Run git without a shell and return what it prints to stdout. Throws with git's own words if it fails. */
function git(cwd: string, args: string[], stdin = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    // Literal pathspecs: a file may have a name like `[id].ts`, which must not act as a pattern.
    const child = spawn("git", ["--literal-pathspecs", ...args], { cwd, stdio: "pipe", windowsHide: true });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error("Could not start git. Is it installed?") : error),
    );
    child.on("close", (code) => {
      const output = Buffer.concat(stdout).toString("utf8");
      if (code === 0) return resolve(output);
      const said = [Buffer.concat(stderr).toString("utf8").trim(), output.trim()].filter((text) => text).join("\n");
      reject(new Error(`"git ${args[0]}" failed (exit code ${code}).\n${said}`.trimEnd()));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}

function splitNul(output: string): string[] {
  return output.split("\0").filter((part) => part);
}

/**
 * Files under `cwd` with uncommitted changes, including new and deleted ones.
 * Relative to `cwd`, with forward slashes, sorted. Ignored files are left out.
 */
export async function changedFiles(cwd: string): Promise<string[]> {
  let prefix: string;
  try {
    // Git reports paths from the top of the repository, which may be above the project.
    prefix = (await git(cwd, ["rev-parse", "--show-prefix"])).replace(/\r?\n$/, "");
  } catch (error) {
    if (!String(error).includes("not a git repository")) throw error;
    throw new Error(`${cwd} is not a git repository. Run "git init" and commit your files first.`);
  }
  const status = await git(cwd, ["status", "--porcelain", "-z", "--untracked-files=all", "--no-renames", "--", "."]);
  return splitNul(status)
    .map((entry) => entry.slice(3 + prefix.length))
    .sort();
}

/** Commit the given changed files, and nothing else that may be staged. Returns undefined if there is nothing to commit. */
export async function commitFiles(cwd: string, files: string[], message: string): Promise<Commit | undefined> {
  if (files.length === 0) return undefined;
  // The list goes through stdin, because a command line has a length limit.
  const fromStdin = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  const list = files.join("\0");
  await git(cwd, ["add", "--all", ...fromStdin], list);
  await git(cwd, ["commit", "--quiet", "--only", "-m", message, ...fromStdin], list);
  return { id: (await git(cwd, ["rev-parse", "--short", "HEAD"])).trim(), message };
}

/** Commits that touch `cwd` and whose message starts with `prefix`, oldest first. */
export async function commitsStartingWith(cwd: string, prefix: string): Promise<Commit[]> {
  const log = await git(cwd, [
    "log",
    "--reverse",
    "--format=%h %s",
    "--fixed-strings",
    `--grep=${prefix}`,
    "--",
    ".",
  ]);
  return log
    .split("\n")
    .map((line) => ({ id: line.slice(0, line.indexOf(" ")), message: line.slice(line.indexOf(" ") + 1) }))
    .filter((commit) => commit.message.startsWith(prefix));
}

/** Files under `cwd` that a commit changed, relative to `cwd`. */
export async function filesInCommit(cwd: string, id: string): Promise<string[]> {
  return splitNul(
    await git(cwd, ["diff-tree", "--root", "--no-commit-id", "--name-only", "--no-renames", "--relative", "-r", "-z", id]),
  );
}
