import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type InitResult =
  | { status: "created"; created: string[] }
  | { status: "already-initialized" };

export const DEFAULT_CONFIG = {
  testCommand: 'npx vitest run -t "{filter}"',
  maxAttempts: 5,
};

/**
 * Set up the specs-core/ folder in `cwd`. Never overwrites: if specs-core/
 * already exists, nothing is created or changed.
 * Returned paths are relative to `cwd` and use forward slashes.
 */
export function initProject(cwd: string): InitResult {
  const root = join(cwd, "specs-core");
  if (existsSync(root)) {
    return { status: "already-initialized" };
  }

  mkdirSync(root);
  mkdirSync(join(root, "specs"));
  writeFileSync(join(root, "config.json"), JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n");

  return {
    status: "created",
    created: ["specs-core/", "specs-core/specs/", "specs-core/config.json"],
  };
}
