import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initProject } from "../src/core/index.js";

const EXPECTED_CONFIG = `{
  "testCommand": "npx vitest run -t \\"{filter}\\"",
  "maxAttempts": 5
}
`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "specs-core-init-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("initProject (core)", () => {
  it("0001/AC1: creates specs-core/specs/ as an empty directory", () => {
    initProject(dir);
    const specs = join(dir, "specs-core", "specs");
    expect(statSync(specs).isDirectory()).toBe(true);
    expect(readdirSync(specs)).toEqual([]);
  });

  it("0001/AC2: creates config.json with the exact default content", () => {
    initProject(dir);
    const config = readFileSync(join(dir, "specs-core", "config.json"), "utf8");
    expect(config).toBe(EXPECTED_CONFIG);
    expect(JSON.parse(config)).toEqual({
      testCommand: 'npx vitest run -t "{filter}"',
      maxAttempts: 5,
    });
  });

  it("0001/AC3: leaves an existing specs-core folder untouched", () => {
    const root = join(dir, "specs-core");
    mkdirSync(join(root, "specs"), { recursive: true });
    writeFileSync(join(root, "config.json"), '{"custom":true}');
    writeFileSync(join(root, "specs", "0001-mine.md"), "# mine\n");

    const result = initProject(dir);

    expect(result).toEqual({ status: "already-initialized" });
    expect(readdirSync(root).sort()).toEqual(["config.json", "specs"]);
    expect(readdirSync(join(root, "specs"))).toEqual(["0001-mine.md"]);
    expect(readFileSync(join(root, "config.json"), "utf8")).toBe('{"custom":true}');
    expect(readFileSync(join(root, "specs", "0001-mine.md"), "utf8")).toBe("# mine\n");
  });

  it("0001/AC3: creates nothing when specs-core/ exists but is empty", () => {
    mkdirSync(join(dir, "specs-core"));
    expect(initProject(dir)).toEqual({ status: "already-initialized" });
    expect(readdirSync(join(dir, "specs-core"))).toEqual([]);
  });

  it("0001/AC5: returns the created paths relative to cwd and prints nothing", () => {
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const out = vi.spyOn(process.stdout, "write");
    const err = vi.spyOn(process.stderr, "write");

    const result = initProject(dir);

    expect(result).toEqual({
      status: "created",
      created: ["specs-core/", "specs-core/specs/", "specs-core/config.json"],
    });
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });
});
