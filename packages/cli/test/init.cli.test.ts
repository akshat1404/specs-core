import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));

let dir: string;

function runInit(cwd: string) {
  const result = spawnSync(process.execPath, [cliPath, "init"], { cwd, encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

beforeAll(() => {
  if (!existsSync(cliPath)) {
    throw new Error(`Built CLI not found at ${cliPath}. Run "pnpm build" first.`);
  }
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "specs-core-init-cli-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("specs-core init (built CLI)", () => {
  it("0001/AC3: prints a message containing 'already', changes nothing and exits 0", () => {
    const root = join(dir, "specs-core");
    mkdirSync(root);
    writeFileSync(join(root, "config.json"), "keep me");

    const { code, stdout } = runInit(dir);

    expect(code).toBe(0);
    expect(stdout).toContain("already");
    expect(readdirSync(root)).toEqual(["config.json"]);
    expect(readFileSync(join(root, "config.json"), "utf8")).toBe("keep me");
  });

  it("0001/AC4: prints each created path, then the bootstrap message, and exits 0", () => {
    const { code, stdout } = runInit(dir);

    expect(code).toBe(0);
    const lines = stdout.split(/\r?\n/).filter((l) => l.length > 0);
    expect(lines).toEqual([
      "specs-core/",
      "specs-core/specs/",
      "specs-core/config.json",
      "specs-core bootstrapped!",
      "Write your first spec in specs-core/specs/, e.g. specs-core/specs/0001-my-feature.md",
    ]);
  });
});
