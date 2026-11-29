import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const cliPath = fileURLToPath(new URL("../dist/cli/index.js", import.meta.url));

function runCli(...args: string[]) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("specs-core CLI (built)", () => {
  beforeAll(() => {
    if (!existsSync(cliPath)) {
      throw new Error(`Built CLI not found at ${cliPath}. Run "pnpm build" first.`);
    }
  });

  it.each(["init", "run"])("%s prints 'not implemented yet' and exits 0", (cmd) => {
    const { code, stdout } = runCli(cmd);
    expect(code).toBe(0);
    expect(stdout).toContain("not implemented yet");
  });

  it("exits 1 for an unknown command", () => {
    const { code, stderr } = runCli("bogus");
    expect(code).toBe(1);
    expect(stderr).toContain("Unknown command: bogus");
  });

  it("--help prints usage mentioning both commands", () => {
    const { code, stdout } = runCli("--help");
    expect(code).toBe(0);
    expect(stdout).toContain("Usage: specs-core");
    expect(stdout).toContain("init");
    expect(stdout).toContain("run");
  });

  it("no command prints usage", () => {
    const { code, stdout } = runCli();
    expect(code).toBe(0);
    expect(stdout).toContain("Usage: specs-core");
  });
});
