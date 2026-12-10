// The language status item of the active rule's deployment state (SPEC §11, #38). Glue: the text is
// deploymentState.ts's.
import * as vscode from "vscode";

import type { FeatureContext } from "../../core/context";
import { OBJECT_TYPE_LANGUAGES } from "../../core/lsp";
import { PREVIEW_DEPLOY } from "./actions";
import { activeRuleState, DEPLOYMENT_LEGEND } from "./deploymentState";

export class DeploymentStatus implements vscode.Disposable {
  private readonly item = vscode.languages.createLanguageStatusItem("opentide.sidebar.deployment", {
    language: OBJECT_TYPE_LANGUAGES.rule,
  });
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly ctx: FeatureContext) {
    this.item.name = "opentide deployment";
    this.disposables.push(
      this.item,
      vscode.window.onDidChangeActiveTextEditor(() => this.render()),
      // The core sets `opentide-rule` after a file opens: VS Code reopens the document in the new language.
      vscode.workspace.onDidOpenTextDocument((document) => {
        if (document === vscode.window.activeTextEditor?.document) this.render();
      }),
      { dispose: ctx.catalog.onDidChange(() => this.render()).dispose },
    );
    this.render();
  }

  private render(): void {
    const item = this.item;
    const document = vscode.window.activeTextEditor?.document;
    // Only rule files match the item's selector; the item keeps its last text for anything else.
    if (document?.languageId !== OBJECT_TYPE_LANGUAGES.rule) return;
    if (document.uri.scheme !== "file") {
      this.show("$(cloud-upload) —", "The deployment state needs the rule in a local folder.");
      return;
    }
    const folder = this.ctx.folders.folderOf(document.uri);
    if (!folder) {
      this.show("$(cloud-upload) —", "The rule is in no opentide folder.");
      return;
    }
    const catalog = this.ctx.catalog.get(folder.path);
    // An editor-only runtime's catalogue (the language server's) has no platforms or deployment.
    const full = catalog.source !== "server";
    const state = activeRuleState(
      document.uri.fsPath,
      full ? catalog.catalog?.objects : undefined,
      {
        loading: catalog.refreshing || catalog.status === "loading" || catalog.status === "empty",
        unavailable: full
          ? catalog.unavailable?.message
          : (catalog.unavailable?.message ?? "Needs opentide."),
        error: catalog.status === "error" ? (catalog.error ?? "The catalogue failed to load.") : undefined,
      },
      process.platform === "win32",
    );
    item.busy = state.kind === "loading";
    item.severity = vscode.LanguageStatusSeverity.Information;
    if (state.kind === "loading") {
      this.show("$(cloud-upload) …", "Reading the deployment state…");
    } else if (state.kind === "unknown") {
      this.show("$(cloud-upload) —", state.reason);
    } else {
      this.show(`$(cloud-upload) ${state.text}`, DEPLOYMENT_LEGEND, {
        title: "Preview Deploy",
        command: PREVIEW_DEPLOY,
        arguments: [{ uuid: state.uuid, folder: folder.path }],
        tooltip: `Preview a deploy of ${state.name} (a dry run: nothing is sent)`,
      });
    }
  }

  private show(text: string, detail: string, command?: vscode.Command): void {
    this.item.text = text;
    this.item.detail = detail;
    this.item.command = command;
  }

  dispose(): void {
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}
