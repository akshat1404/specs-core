// The parts of the VS Code API this extension uses. VS Code provides the
// module at run time. Full signatures: https://code.visualstudio.com/api/references/vscode-api
declare module "vscode" {
  export interface Disposable {
    dispose(): unknown;
  }
  export interface ExtensionContext {
    readonly subscriptions: Disposable[];
  }
  export interface Uri {
    readonly fsPath: string;
  }
  export interface TextDocument {
    readonly uri: Uri;
    readonly isDirty: boolean;
    save(): Thenable<boolean>;
  }
  export class Range {
    constructor(startLine: number, startCharacter: number, endLine: number, endCharacter: number);
  }
  export class CodeLens {
    constructor(range: Range, command: { title: string; tooltip?: string; command: string; arguments?: unknown[] });
  }
  export enum ViewColumn {
    Beside = -2,
  }
  export interface Webview {
    html: string;
    postMessage(message: unknown): Thenable<boolean>;
    onDidReceiveMessage(listener: (message: unknown) => void): Disposable;
  }
  export interface WebviewPanel extends Disposable {
    readonly webview: Webview;
    reveal(): void;
    onDidDispose(listener: () => void): Disposable;
  }
  export namespace languages {
    function registerCodeLensProvider(
      selector: { scheme: string; pattern: string },
      provider: { provideCodeLenses(document: TextDocument): CodeLens[] },
    ): Disposable;
  }
  export namespace commands {
    function registerCommand(command: string, callback: (...args: unknown[]) => unknown): Disposable;
  }
  export namespace window {
    const activeTextEditor: { readonly document: TextDocument } | undefined;
    function createWebviewPanel(
      viewType: string,
      title: string,
      show: { viewColumn: ViewColumn; preserveFocus?: boolean },
      options: { enableScripts: boolean; localResourceRoots: Uri[] },
    ): WebviewPanel;
    function showInformationMessage(message: string): Thenable<unknown>;
  }
  export namespace workspace {
    const textDocuments: readonly TextDocument[];
  }
}
