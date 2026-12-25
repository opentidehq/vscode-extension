// Diagnostics (#13) in VS Code. Needs a VS Code download (CI); the runtime parts need OPENTIDE_TEST_BIN.
import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import { activated, fixture, waitFor } from "./helpers";

const codeOf = (d: vscode.Diagnostic): string | undefined =>
  typeof d.code === "object" ? String(d.code.value) : d.code === undefined ? undefined : String(d.code);

describe("diagnostics (#13)", () => {
  it("registers its commands", async () => {
    await activated();
    const commands = await vscode.commands.getCommands(true);
    for (const id of [
      "opentide.diagnostics.validateWorkspace",
      "opentide.diagnostics.lintWorkspace",
      "opentide.diagnostics.validateFile",
      "opentide.diagnostics.explain",
      "opentide.diagnostics.fixAllSafe",
    ])
      assert.ok(commands.includes(id), id);
  });

  it("shows one squiggle per finding: validate drops what the server reports", async function () {
    const api = await activated();
    if (!api.ctx.runtime.current || !api.ctx.backend.availability().available) this.skip();
    // `tlp: ambr` in a paths.toml rule folder: validate and the language server both report vocab_unknown.
    const uri = fixture("detections", "rules", "misspelled-tlp.yaml");
    const line = 4;
    // The sources the dedupe decides between. A task's `$opentide` problems (`opentide task`, left by the
    // runner tests' validate task) are VS Code's own, next to these: a task run is the user's to clear.
    const deduped = new Set(["opentide", "opentide validate", "opentide lint"]);
    const at = (d: vscode.Diagnostic) =>
      deduped.has(d.source ?? "") && codeOf(d) === "vocab_unknown" && d.range.start.line === line;
    const findings = () => vscode.languages.getDiagnostics(uri).filter(at);
    // Closed, one of the two shows it. From opentide 1.6 the language server reports the closed files of a paths.toml
    // folder too (opentide#4917), so validate's is dropped here already; before, only validate reports the file.
    await vscode.commands.executeCommand("opentide.diagnostics.validateWorkspace");
    await waitFor(() => findings().length === 1 || undefined);
    // Open, the language server reports the same code on the same line: validate's goes, one squiggle stays.
    await vscode.window.showTextDocument(uri);
    const all = await waitFor(() => {
      const diagnostics = findings();
      return diagnostics.some((d) => d.source === "opentide") &&
        !diagnostics.some((d) => d.source === "opentide validate")
        ? diagnostics
        : undefined;
    });
    assert.equal(all.length, 1, all.map((d) => `${d.source} ${codeOf(d)}:${d.range.start.line}`).join(", "));
    // And then it rests: nothing left to show for validate must not be written again and again (20 times a second).
    let changes = 0;
    const listener = vscode.languages.onDidChangeDiagnostics(({ uris }) => {
      if (uris.some((changed) => changed.toString() === uri.toString())) changes += 1;
    });
    await new Promise((resolve) => setTimeout(resolve, 2000));
    listener.dispose();
    assert.ok(changes <= 5, `the file's problems were written ${changes} times in 2 s`);
  });

  it("explains a code in a Markdown preview, offline", async function () {
    const api = await activated();
    if (!api.ctx.backend.availability().available) this.skip();
    await vscode.commands.executeCommand("opentide.diagnostics.explain", "vocab_unknown");
    await waitFor(() =>
      vscode.workspace.textDocuments.find(
        (d) => d.uri.scheme === "opentide-explain" && d.getText().includes("vocab_unknown"),
      ),
    );
  });
});
