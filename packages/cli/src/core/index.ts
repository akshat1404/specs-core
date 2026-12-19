// Core logic (loop, agent, tests, spec, git, locks, preflight) lives here.
// core/ never prints or prompts: it takes inputs and returns results.
export { initProject, DEFAULT_CONFIG, type InitResult } from "./init.js";
export {
  runSpec,
  loadConfig,
  specIdFromPath,
  buildPrompt,
  DEFAULT_AGENT_COMMAND,
  type RunConfig,
  type RunOptions,
  type RunEvent,
  type RunResult,
  type CommandResult,
} from "./loop.js";
export { readLocks, findChangedLocks, type LockEntry, type Locks } from "./locks.js";
export {
  prepareTests,
  applyDecisions,
  parseRequirements,
  readRequirements,
  describeMissing,
  buildTestWritingPrompt,
  buildTestRemovalPrompt,
  type Requirement,
  type CandidateTest,
  type TestProblem,
  type RemovalResult,
  type PreparedTests,
  type TestsEvent,
  type PrepareTestsOptions,
  type ApplyDecisionsOptions,
  type DecisionsResult,
} from "./tests.js";
export { requireCleanProject, commitSpec, commitTests, finishRun, type RecordOptions } from "./record.js";
export type { Commit } from "./git.js";
export { runFlow, locateSpec, type FlowEvent, type FlowOptions, type FlowResult, type SpecLocation } from "./flow.js";
