import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// "vscode" only exists inside VS Code, so tests use a small fake.
export default defineConfig({
  resolve: { alias: { vscode: fileURLToPath(new URL("./test/helpers/fakeVscode.ts", import.meta.url)) } },
});
