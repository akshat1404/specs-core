import { randomBytes } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { CandidateTest, Commit, FlowEvent, FlowResult, Requirement } from "specs-core/dist/core/index.js";

interface Step {
  id: string;
  label: string;
  status: "running" | "done" | "failed";
  detail?: string;
}

/** Everything the screen shows, built up from the flow's events. */
export interface View {
  steps: Step[];
  requirements: Requirement[];
  review?: { tests: CandidateTest[]; notes: string[]; answers: Record<string, boolean> };
  commits: Commit[];
  result?: FlowResult;
}

export const EMPTY_VIEW: View = { steps: [], requirements: [], commits: [] };

export function addEvent(view: View, event: FlowEvent): View {
  const updateStep = (id: string, change: Partial<Step>): View => ({
    ...view,
    steps: view.steps.map((s) => (s.id === id ? { ...s, ...change } : s)),
  });
  switch (event.type) {
    case "step-start":
      return { ...view, steps: [...view.steps, { id: event.step, label: event.label, status: "running" }] };
    case "step-done":
      return updateStep(event.step, { status: "done", ...(event.detail ? { detail: event.detail } : {}) });
    case "step-failed":
      return updateStep(event.step, { status: "failed" });
    case "requirements":
      return { ...view, requirements: event.requirements };
    case "tests-ready":
      return { ...view, review: { tests: event.tests, notes: event.notes, answers: {} } };
    case "test-answered":
      if (!view.review) return view;
      return {
        ...view,
        review: { ...view.review, answers: { ...view.review.answers, [event.name]: event.approved } },
      };
    case "commit":
      return { ...view, commits: [...view.commits, event.commit] };
    case "result":
      return { ...view, result: event.result };
  }
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ENTITIES[c]!);
}

function renderRequirement({ id, text }: Requirement): string {
  return `<li><b>${escape(id)}</b> ${escape(text)}</li>`;
}

function renderTest(view: View, test: CandidateTest, index: number): string {
  const answer = view.review!.answers[test.name];
  const requirements = view.requirements.filter((r) => test.requirements.includes(r.id));
  const button = (value: string, label: string) =>
    `<button data-answer="${value}" data-test="${index}" aria-label="${label}: ${escape(test.description)}">${label}</button>`;
  return `<li class="test">
<div class="description">${escape(test.description)}</div>
<ul class="plain">${requirements.map(renderRequirement).join("")}</ul>
<div class="file">${escape(test.file)}</div>
${
  answer === undefined
    ? `<div class="answers">${button("approve", "Approve")} ${button("reject", "Reject")}</div>`
    : `<div class="answer">${answer ? "✓ Approved" : "✗ Rejected"}</div>`
}
</li>`;
}

function renderResult(result: FlowResult): string {
  const heading = { passed: "Passed", failed: "Failed", cancelled: "Stopped" }[result.status];
  return `<section class="result ${result.status}" role="status">
<h2>${heading}</h2>
${result.failedStep ? `<p>Failed at: ${escape(result.failedStep)}</p>` : ""}
<p class="message">${escape(result.message)}</p>
${result.details ? `<pre>${escape(stripVTControlCharacters(result.details))}</pre>` : ""}
</section>`;
}

export function renderView(view: View): string {
  const parts = [
    `<ol class="steps">${view.steps
      .map(
        (s) =>
          `<li class="step ${s.status}"><span class="label">${escape(s.label)}</span>` +
          `${s.detail ? `<span class="detail">${escape(s.detail)}</span>` : ""}</li>`,
      )
      .join("")}</ol>`,
  ];
  if (view.requirements.length > 0) {
    parts.push(`<h2>Requirements</h2><ul class="plain">${view.requirements.map(renderRequirement).join("")}</ul>`);
  }
  if (view.review) {
    const { tests, notes, answers } = view.review;
    const answered = Object.keys(answers).length;
    parts.push(
      `<h2>Tests (${answered} of ${tests.length} answered)</h2>`,
      ...notes.map((note) => `<p class="note">${escape(note)}</p>`),
      `<ol class="tests">${tests.map((test, i) => renderTest(view, test, i)).join("")}</ol>`,
    );
  }
  if (view.commits.length > 0) {
    const items = view.commits.map((c) => `<li class="commit"><code>${escape(c.id)}</code> ${escape(c.message)}</li>`);
    parts.push(`<h2>Commits</h2><ul class="plain">${items.join("")}</ul>`);
  }
  if (view.result) parts.push(renderResult(view.result));
  return parts.join("\n");
}

const STYLE = `
body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 8px 20px 32px; line-height: 1.5; }
h1 { font-size: 1.4em; } h2 { font-size: 1.1em; margin-top: 1.6em; }
ol.steps, ul.plain, ol.tests { list-style: none; padding: 0; margin: 0; }
.step::before { display: inline-block; width: 1.5em; content: "●"; }
.step.running { font-weight: 600; }
.step.running::before { color: var(--vscode-progressBar-background); animation: pulse 1.2s ease-in-out infinite; }
.step.done::before { content: "✓"; color: var(--vscode-testing-iconPassed); }
.step.failed::before { content: "✗"; color: var(--vscode-testing-iconFailed); }
.detail, .file { color: var(--vscode-descriptionForeground); }
.detail { margin-left: 0.8em; }
.test { border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 10px 14px; margin: 10px 0; }
.description { font-weight: 600; }
.answers, .answer { margin-top: 8px; }
button { font: inherit; padding: 3px 14px; border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer;
  color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
button[data-answer="reject"] { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.result { margin-top: 24px; padding: 4px 16px 12px; border-left: 4px solid var(--vscode-panel-border); }
.result.passed { border-color: var(--vscode-testing-iconPassed); }
.result.failed { border-color: var(--vscode-testing-iconFailed); }
.message { white-space: pre-wrap; }
pre { overflow: auto; max-height: 60vh; padding: 10px; background: var(--vscode-textCodeBlock-background); }
@keyframes pulse { 50% { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .step.running::before { animation: none; } }
`;

// Runs inside the screen: it shows the HTML it is sent and passes clicks back.
const SCRIPT = `
const vscode = acquireVsCodeApi();
const view = document.getElementById("view");
const scrolledTo = new Set();
window.addEventListener("message", ({ data }) => {
  const hadFocus = document.activeElement?.closest("[data-answer]");
  view.innerHTML = data.html;
  if (hadFocus) view.querySelector("[data-answer]")?.focus();
  // The approvals and the result can start below the visible part, so show each once when it appears.
  for (const selector of [".answers", ".result"]) {
    const found = view.querySelector(selector);
    if (found && !scrolledTo.has(selector)) {
      scrolledTo.add(selector);
      found.closest(".test, .result").scrollIntoView({ block: "nearest" });
    }
  }
});
view.addEventListener("click", ({ target }) => {
  const button = target.closest("[data-answer]");
  if (button) {
    vscode.postMessage({ type: "answer", test: Number(button.dataset.test), approved: button.dataset.answer === "approve" });
  }
});
vscode.postMessage({ type: "ready" });
`;

/** The page around the view. Its content security policy allows only its own style and script. */
export function renderPage(title: string): string {
  const nonce = randomBytes(16).toString("hex");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>${escape(title)}</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<h1>${escape(title)}</h1>
<div id="view"></div>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
