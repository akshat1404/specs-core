#!/usr/bin/env node

const USAGE = `Usage: specs-core <command>

Commands:
  init    Set up specs-core in the current project
  run     Run the loop for the latest unfinished spec

Options:
  -h, --help    Show this help`;

function main(argv: string[]): number {
  const command = argv[0];

  switch (command) {
    case undefined:
    case "--help":
    case "-h":
      console.log(USAGE);
      return 0;
    case "init":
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
