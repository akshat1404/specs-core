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
} from "./loop.js";
export {
  prepareTests,
  applyDecisions,
  parseRequirements,
  readLocks,
  findChangedLocks,
  buildTestWritingPrompt,
  buildTestRemovalPrompt,
  type Requirement,
  type CandidateTest,
  type TestProblem,
  type RemovalResult,
  type PreparedTests,
  type TestsEvent,
  type PrepareTestsOptions,
  type LockEntry,
  type Locks,
  type ApplyDecisionsOptions,
  type DecisionsResult,
} from "./tests.js";
