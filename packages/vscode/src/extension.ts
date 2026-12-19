import { basename } from "node:path";
import { locateSpec } from "specs-core/dist/core/index.js";
import * as vscode from "vscode";
import { RunScreen } from "./runScreen.js";

const RUN_COMMAND = "specs-core.runSpec";

export function activate(context: { subscriptions: vscode.Disposable[] }): void {
  /** The latest screen of each project. Two runs in one project would change the same files. */
  const screens = new Map<string, RunScreen>();

  const runSpec = async (arg: unknown): Promise<void> => {
    const path = typeof arg === "string" ? arg : vscode.window.activeTextEditor?.document.uri.fsPath;
    const spec = path === undefined ? undefined : locateSpec(path);
    if (path === undefined || spec === undefined) {
      void vscode.window.showInformationMessage("Open a spec file in specs-core/specs/ first, e.g. 0001-my-feature.md.");
      return;
    }
    const unsaved = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === path && d.isDirty);
    if (unsaved && !(await unsaved.save())) {
      void vscode.window.showInformationMessage(`${basename(path)} could not be saved, so it was not run.`);
      return;
    }

    const previous = screens.get(spec.cwd);
    if (previous?.running) {
      if (previous.closed) {
        void vscode.window.showInformationMessage("The run you closed is still stopping. Try again in a moment.");
      } else {
        previous.reveal();
        if (previous.specPath !== spec.specPath) {
          void vscode.window.showInformationMessage(`${basename(previous.specPath)} is still running in this project.`);
        }
      }
      return;
    }
    previous?.close();
    screens.set(spec.cwd, new RunScreen(spec));
  };

  context.subscriptions.push(
    vscode.commands.registerCommand(RUN_COMMAND, runSpec),
    vscode.languages.registerCodeLensProvider(
      { scheme: "file", pattern: "**/specs-core/specs/*.md" },
      {
        provideCodeLenses: ({ uri }) =>
          locateSpec(uri.fsPath) === undefined
            ? []
            : [
                new vscode.CodeLens(new vscode.Range(0, 0, 0, 0), {
                  title: "$(play) Run spec",
                  tooltip: "Write the tests, approve them, then build",
                  command: RUN_COMMAND,
                  arguments: [uri.fsPath],
                }),
              ],
      },
    ),
    { dispose: () => screens.forEach((screen) => screen.close()) },
  );
}
