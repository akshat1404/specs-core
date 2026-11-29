// Core logic (loop, agent, tests, spec, git, locks, preflight) lives here.
// core/ never prints or prompts: it takes inputs and returns results.
export { initProject, DEFAULT_CONFIG, type InitResult } from "./init.js";
