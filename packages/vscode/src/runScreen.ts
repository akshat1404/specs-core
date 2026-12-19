import { basename } from "node:path";
import { runFlow, type SpecLocation } from "specs-core/dist/core/index.js";
import * as vscode from "vscode";
import { addEvent, EMPTY_VIEW, renderPage, renderView, type View } from "./view.js";

/** One run of a spec and the screen that shows it. Closing the screen stops the run. */
export class RunScreen {
  readonly specPath: string;
  running = true;
  closed = false;
  private view: View = EMPTY_VIEW;
  private readonly panel: vscode.WebviewPanel;
  private readonly abort = new AbortController();
  /** Tests waiting for an answer, by name. */
  private readonly waiting = new Map<string, (approved: boolean) => void>();

  constructor(spec: SpecLocation) {
    this.specPath = spec.specPath;
    const title = `Run ${basename(spec.specPath)}`;
    this.panel = vscode.window.createWebviewPanel(
      "specs-core.run",
      title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [] },
    );
    this.panel.onDidDispose(() => {
      this.closed = true;
      this.abort.abort();
    });
    this.panel.webview.onDidReceiveMessage((message) => this.receive(message));
    this.panel.webview.html = renderPage(title);

    void runFlow({
      ...spec,
      signal: this.abort.signal,
      review: (test) => new Promise((resolve) => this.waiting.set(test.name, resolve)),
      onEvent: (event) => {
        this.view = addEvent(this.view, event);
        this.show();
      },
    }).finally(() => (this.running = false));
  }

  reveal(): void {
    this.panel.reveal();
  }

  close(): void {
    if (!this.closed) this.panel.dispose();
  }

  private show(): void {
    if (!this.closed) void this.panel.webview.postMessage({ html: renderView(this.view) });
  }

  private receive(message: unknown): void {
    const { type, test, approved } = message as { type?: unknown; test?: unknown; approved?: unknown };
    // VS Code discards a hidden page and loads it again later, so it asks for the current screen.
    if (type === "ready") this.show();
    if (type === "answer" && typeof test === "number" && typeof approved === "boolean") {
      const name = this.view.review?.tests[test]?.name;
      if (name !== undefined) this.waiting.get(name)?.(approved);
    }
  }
}
