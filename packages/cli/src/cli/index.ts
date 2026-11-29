#!/usr/bin/env node
import { initProject } from "../core/index.js";

const USAGE = `Usage: specs-core <command>

Commands:
  init    Set up specs-core in the current project
  run     Run the loop for the latest unfinished spec

Options:
  -h, --help    Show this help`;

function runInit(cwd: string): number {
  const result = initProject(cwd);
  if (result.status === "already-initialized") {
    console.log("specs-core/ already exists here. Nothing was changed.");
    return 0;
  }
  for (const path of result.created) {
    console.log(path);
  }
  console.log("specs-core bootstrapped!");
  console.log("Write your first spec in specs-core/specs/, e.g. specs-core/specs/0001-my-feature.md");
  return 0;
}

function main(argv: string[]): number {
  const command = argv[0];

  switch (command) {
    case undefined:
    case "--help":
    case "-h":
      console.log(USAGE);
      return 0;
    case "init":
      return runInit(process.cwd());
    case "run":
      console.log("not implemented yet");
      return 0;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(USAGE);
      return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
