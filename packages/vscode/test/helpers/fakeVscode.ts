// A fake of the few parts of the VS Code API the extension uses. It records
// what the extension registers and shows, so tests can click and look.

type Listener<T> = (value: T) => void;

export class FakePanel {
  disposed = false;
  revealed = 0;
  /** Every version of the screen that was shown, oldest first. */
  shown: string[] = [];
  private messageListeners: Listener<unknown>[] = [];
  private disposeListeners: Listener<void>[] = [];

  constructor(
    readonly title: string,
    readonly column: unknown,
  ) {}

  webview = {
    html: "",
    cspSource: "fake:",
    postMessage: async (message: { html: string }) => {
      this.shown.push(message.html);
      return true;
    },
    onDidReceiveMessage: (listener: Listener<unknown>) => {
      this.messageListeners.push(listener);
      return { dispose() {} };
    },
  };

  onDidDispose(listener: Listener<void>) {
    this.disposeListeners.push(listener);
    return { dispose() {} };
  }

  reveal() {
    this.revealed++;
  }

  dispose() {
    this.disposed = true;
    for (const listener of this.disposeListeners) listener();
  }

  /** Act as the page: send a message to the extension. */
  send(message: unknown) {
    for (const listener of this.messageListeners) listener(message);
  }

  get screen(): string {
    return this.shown.at(-1) ?? "";
  }
}

interface LensProvider {
  provideCodeLenses(document: unknown): CodeLens[];
}

export const fake = {
  panels: [] as FakePanel[],
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  lensProviders: [] as LensProvider[],
  messages: [] as string[],
};

export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}
}

export class CodeLens {
  constructor(
    readonly range: Range,
    readonly command: { title: string; command: string; arguments?: unknown[] },
  ) {}
}

export const ViewColumn = { Beside: -2 };

export const languages = {
  registerCodeLensProvider(_selector: unknown, provider: LensProvider) {
    fake.lensProviders.push(provider);
    return { dispose() {} };
  },
};

export const commands = {
  registerCommand(name: string, run: (...args: unknown[]) => unknown) {
    fake.commands.set(name, run);
    return { dispose() {} };
  },
};

export const window = {
  activeTextEditor: undefined,
  createWebviewPanel(_type: string, title: string, show: { viewColumn: unknown }) {
    const panel = new FakePanel(title, show.viewColumn);
    fake.panels.push(panel);
    return panel;
  },
  async showInformationMessage(message: string) {
    fake.messages.push(message);
  },
};

export const workspace = { textDocuments: [] as { uri: { fsPath: string }; isDirty: boolean; save(): Promise<boolean> }[] };
