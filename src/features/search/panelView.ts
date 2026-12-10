// The Search panel (SPEC §10.3, level 3): a tree in the opentide sidebar with the query's facets and
// counts, its results by type, and the saved searches. Glue only: the nodes are panel.ts, the saved list
// saved.ts. Its actions hand over to the diagnostics, graph and deploy-plan features' commands.
import * as vscode from "vscode";

import { objectIcon } from "../../core/catalog/objectIcons";
import type { FeatureContext } from "../../core/context";
import { openItem, problemCounts, problemsOf } from "./glue";
import { type ItemProblems, type SearchOutcome, search } from "./match";
import {
  deployTarget,
  type FacetKey,
  FACETS,
  graphTarget,
  itemsOf,
  leftOut,
  nodeId,
  type PanelNode,
  panelNodes,
  resultSummary,
  toggleFacet,
  validateTargets,
} from "./panel";
import { asksPlaceholders } from "./placeholders";
import { plural } from "./present";
import { isEmptyQuery, parseQuery } from "./query";
import {
  addSaved,
  PANEL_QUERY_KEY,
  parseSaved,
  removeSaved,
  SAVED_SEARCHES_KEY,
  type SavedSearch,
  suggestedName,
} from "./saved";
import type { IndexCache, SearchItem } from "./searchIndex";
import { SettledWindow, type UnreviewedCache } from "./unreviewed";

export const PANEL_VIEW = "opentide.search.panel";
/** The diagnostics feature validates a file into Problems. */
const VALIDATE_FILE = "opentide.diagnostics.validateFile";
/** The graph, focused on `{uuids, folder}`. */
const GRAPH_OPEN = "opentide.graph.open";
/** The deploy plan of `{uuids, folder}` (`deploy --dry-run --uuid …`). */
const DEPLOY_PLAN_OPEN = "opentide.deployPlan.open";
/** Validating more files than this asks first. */
const CONFIRM_VALIDATE = 50;

const isNode = (value: unknown): value is PanelNode =>
  typeof value === "object" && value !== null && typeof (value as { kind?: unknown }).kind === "string";

const isFacetKey = (value: unknown): value is FacetKey => FACETS.some((facet) => facet.key === value);

export class SearchPanel implements vscode.TreeDataProvider<PanelNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<PanelNode | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<PanelNode>;
  private readonly disposables: vscode.Disposable[] = [];
  private text: string;
  private roots: PanelNode[] = [];
  private outcome: SearchOutcome | undefined;
  private problems = problemCounts();
  private readonly settledWindow: SettledWindow;
  private diagnosticsTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly ctx: FeatureContext,
    private readonly indexCache: IndexCache,
    private readonly unreviewed: UnreviewedCache,
  ) {
    const stored = ctx.extension.workspaceState.get<unknown>(PANEL_QUERY_KEY);
    this.text = typeof stored === "string" ? stored : "";
    this.settledWindow = new SettledWindow(parseQuery(this.text).unreviewed, 400, () => this.refresh());
    this.view = vscode.window.createTreeView(PANEL_VIEW, {
      treeDataProvider: this,
      canSelectMany: true,
      showCollapseAll: true,
    });
    this.disposables.push(
      this.view,
      this.changed,
      { dispose: ctx.catalog.onDidChange(() => this.refresh()).dispose },
      this.view.onDidChangeVisibility(({ visible }) => {
        if (visible) this.refresh();
      }),
      vscode.languages.onDidChangeDiagnostics(() => {
        if (!this.text.trim()) return;
        if (this.diagnosticsTimer) clearTimeout(this.diagnosticsTimer);
        this.diagnosticsTimer = setTimeout(() => {
          this.problems = problemCounts();
          this.refresh();
        }, 300);
      }),
    );
    void this.setContext();
    this.registerCommands();
  }

  dispose(): void {
    if (this.diagnosticsTimer) clearTimeout(this.diagnosticsTimer);
    this.settledWindow.dispose();
    for (const disposable of this.disposables) disposable.dispose();
  }

  // ── the tree ────────────────────────────────────────────────────────────────────────────────────

  private saved(): SavedSearch[] {
    return parseSaved(this.ctx.extension.workspaceState.get<unknown>(SAVED_SEARCHES_KEY));
  }

  private folders(): string[] {
    return this.ctx.folders.all.map((folder) => folder.path);
  }

  private compute(): PanelNode[] {
    const index = this.indexCache.build(this.folders().map((folder) => this.ctx.catalog.get(folder)));
    const query = parseQuery(this.text);
    const placeholders = asksPlaceholders(query.filters);
    const counts = this.problems;
    const problems = (item: SearchItem): ItemProblems | undefined => problemsOf(counts, item, placeholders);
    const unreviewed =
      query.unreviewed && this.settledWindow.ready(query.unreviewed)
        ? this.unreviewed.get(query.unreviewed, this.folders(), () => this.refresh())
        : undefined;
    this.outcome = isEmptyQuery(query)
      ? undefined
      : search(index, query, { now: Date.now(), problems, ...(unreviewed ? { unreviewed } : {}) });
    this.view.description = this.text.trim() ? resultSummary(this.outcome) : "";
    return panelNodes({
      text: this.text,
      index,
      ...(this.outcome ? { outcome: this.outcome } : {}),
      saved: this.saved(),
      problems,
    });
  }

  private refresh(): void {
    if (this.view.visible) this.changed.fire(undefined);
  }

  getChildren(node?: PanelNode): PanelNode[] {
    if (!node) {
      this.roots = this.compute();
      return this.roots;
    }
    switch (node.kind) {
      case "facets":
      case "group":
      case "savedSearches":
        return [...node.children];
      case "facet":
        return [...node.children];
      default:
        return [];
    }
  }

  getTreeItem(node: PanelNode): vscode.TreeItem {
    const item = this.treeItem(node);
    item.id = nodeId(node);
    return item;
  }

  private treeItem(node: PanelNode): vscode.TreeItem {
    const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
    switch (node.kind) {
      case "notice": {
        const item = new vscode.TreeItem(node.label, None);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        if (node.detail) item.tooltip = node.detail;
        item.contextValue = "notice";
        return item;
      }
      case "facets": {
        const item = new vscode.TreeItem("Facets", Expanded);
        item.iconPath = new vscode.ThemeIcon("filter");
        item.tooltip = "Choose a value to add it to the search; choose it again to take it out.";
        item.contextValue = "facets";
        return item;
      }
      case "facet": {
        const active = node.children.some((value) => value.active);
        const item = new vscode.TreeItem(node.label, node.key === "type" || active ? Expanded : Collapsed);
        item.description = node.children
          .slice(0, 3)
          .map((value) => `${value.value} ${value.count}`)
          .join(" · ");
        item.contextValue = "facet";
        return item;
      }
      case "facetValue": {
        const token = FACETS.find((facet) => facet.key === node.key)?.token ?? node.key;
        const item = new vscode.TreeItem(node.value, None);
        item.description = node.count.toLocaleString("en-US");
        item.iconPath = new vscode.ThemeIcon(node.active ? "pass-filled" : "circle-large-outline");
        item.tooltip = `${node.active ? "Take" : "Add"} ${token}:${node.value} ${node.active ? "out of" : "to"} the search (${plural(node.count, "result")})`;
        item.command = {
          command: "opentide.search.toggleFacet",
          title: "Toggle Facet",
          arguments: [node.key, node.value],
        };
        item.accessibilityInformation = {
          label: `${node.value}, ${plural(node.count, "result")}${node.active ? ", in the search" : ""}`,
        };
        item.contextValue = "facetValue";
        return item;
      }
      case "group": {
        const item = new vscode.TreeItem(node.label, Expanded);
        item.description = node.items.length.toLocaleString("en-US");
        const icon = objectIcon(node.type);
        item.iconPath = new vscode.ThemeIcon(icon.codicon, new vscode.ThemeColor(icon.themeColor));
        item.contextValue = `group.${node.type}`;
        return item;
      }
      case "result":
        return this.resultItem(node);
      case "savedSearches": {
        const item = new vscode.TreeItem("Saved Searches", this.text.trim() ? Collapsed : Expanded);
        item.iconPath = new vscode.ThemeIcon("bookmark");
        item.description = String(node.children.length);
        item.contextValue = "savedSearches";
        return item;
      }
      case "saved": {
        const item = new vscode.TreeItem(node.search.name, None);
        if (node.search.name !== node.search.query) item.description = node.search.query;
        item.iconPath = new vscode.ThemeIcon(node.active ? "search" : "bookmark");
        item.tooltip = `Search for ${node.search.query}`;
        item.command = { command: "opentide.search.runSaved", title: "Run Saved Search", arguments: [node] };
        item.contextValue = "saved";
        return item;
      }
    }
  }

  private resultItem(node: Extract<PanelNode, { kind: "result" }>): vscode.TreeItem {
    const { item: result, problems } = node;
    const item = new vscode.TreeItem(result.name, vscode.TreeItemCollapsibleState.None);
    item.description = node.description;
    const icon = objectIcon(result.type);
    if (result.loadError || problems?.errors)
      item.iconPath = new vscode.ThemeIcon("error", new vscode.ThemeColor("problemsErrorIcon.foreground"));
    else if (problems?.warnings)
      item.iconPath = new vscode.ThemeIcon(
        "warning",
        new vscode.ThemeColor("problemsWarningIcon.foreground"),
      );
    else if (icon.file) {
      const images = vscode.Uri.joinPath(this.ctx.extension.extensionUri, "images");
      item.iconPath = {
        light: vscode.Uri.joinPath(images, `${icon.file}-light.svg`),
        dark: vscode.Uri.joinPath(images, `${icon.file}-dark.svg`),
      };
    } else item.iconPath = new vscode.ThemeIcon(icon.codicon, new vscode.ThemeColor(icon.themeColor));
    const lines = [`**${result.name}** (${result.type})`, "", `\`${result.path}\``];
    if (result.techniques.length > 0) lines.push("", `Techniques: ${result.techniques.join(", ")}`);
    if (result.platforms.length > 0)
      lines.push(
        "",
        `Platforms: ${result.platforms.map((p) => (p.status ? `${p.id} (${p.status})` : p.id)).join(", ")}`,
      );
    if (result.loadError) lines.push("", `$(error) Failed to load: ${result.loadError}`);
    if (problems?.errors) lines.push("", `$(error) ${plural(problems.errors, "error")}`);
    if (problems?.warnings) lines.push("", `$(warning) ${plural(problems.warnings, "warning")}`);
    const tooltip = new vscode.MarkdownString(lines.join("\n"), true);
    item.tooltip = tooltip;
    item.command = { command: "opentide.search.openResult", title: "Open", arguments: [node] };
    item.contextValue = `result.${result.type}`;
    return item;
  }

  // ── the query ───────────────────────────────────────────────────────────────────────────────────

  /** Search for `text` (also kept for the next window). */
  setQuery(text: string): void {
    this.text = text;
    void this.ctx.extension.workspaceState.update(PANEL_QUERY_KEY, text.trim() ? text : undefined);
    void this.setContext();
    // On an opentide without a catalogue yet, ask again once the language server runs.
    for (const folder of this.folders()) {
      const state = this.ctx.catalog.get(folder);
      if (state.status === "unavailable" && !state.symbols && this.ctx.client.current)
        void this.ctx.catalog.refresh(folder, { immediate: true });
    }
    this.refresh();
  }

  private async setContext(): Promise<void> {
    await vscode.commands.executeCommand("setContext", "opentide.search.hasQuery", this.text.trim() !== "");
  }

  /** Type the query, the results following as you type; Escape puts the previous one back. */
  private editQuery(): void {
    const box = vscode.window.createInputBox();
    const before = this.text;
    let accepted = false;
    box.title = "Search Panel";
    box.prompt = "Name, or filters: t:T1003 p:sentinel s:production tactic:credential-access has:errors";
    box.placeholder = "Search the catalogue";
    box.value = this.text;
    box.onDidChangeValue((value) => this.setQuery(value));
    box.onDidAccept(() => {
      accepted = true;
      box.hide();
    });
    box.onDidHide(() => {
      if (!accepted && this.text !== before) this.setQuery(before);
      box.dispose();
    });
    box.show();
  }

  // ── commands ────────────────────────────────────────────────────────────────────────────────────

  private registerCommands(): void {
    const command = (id: string, fn: (...args: unknown[]) => unknown) =>
      this.disposables.push(vscode.commands.registerCommand(id, fn));

    command("opentide.search.showPanel", async (arg) => {
      const query = typeof arg === "string" ? arg : (arg as { query?: unknown } | undefined)?.query;
      if (typeof query === "string") this.setQuery(query);
      await vscode.commands.executeCommand(`${PANEL_VIEW}.focus`);
      if (typeof query !== "string" && !this.text.trim()) this.editQuery();
      // The query shown (integration tests read it).
      return { query: this.text };
    });
    command("opentide.search.editQuery", () => this.editQuery());
    command("opentide.search.clearQuery", () => this.setQuery(""));
    command("opentide.search.refreshPanel", () => {
      this.unreviewed.clear();
      this.problems = problemCounts();
      for (const folder of this.folders()) void this.ctx.catalog.refresh(folder, { immediate: true });
      this.refresh();
    });
    command("opentide.search.toggleFacet", (key, value) => {
      if (isFacetKey(key) && typeof value === "string") this.setQuery(toggleFacet(this.text, key, value));
      return { query: this.text };
    });
    command("opentide.search.openResult", async (arg) => {
      if (isNode(arg) && arg.kind === "result") await openItem(arg.item, false);
    });
    command("opentide.search.saveSearch", () => this.saveSearch());
    command("opentide.search.runSaved", (arg) => {
      if (isNode(arg) && arg.kind === "saved") this.setQuery(arg.search.query);
    });
    command("opentide.search.deleteSaved", async (arg) => {
      if (!isNode(arg) || arg.kind !== "saved") return;
      await this.ctx.extension.workspaceState.update(
        SAVED_SEARCHES_KEY,
        removeSaved(this.saved(), arg.search.name),
      );
      this.refresh();
    });
    command("opentide.search.validate", (arg, args) => this.validate(this.targets(arg, args)));
    command("opentide.search.showInGraph", (arg, args) => this.showInGraph(this.targets(arg, args)));
    command("opentide.search.previewDeploy", (arg, args) => this.previewDeploy(this.targets(arg, args)));
  }

  /** What an action runs on: the nodes it was given, else the selection, else every result. */
  private targets(arg: unknown, args: unknown): SearchItem[] {
    if (Array.isArray(args) && args.every(isNode) && args.length > 0) return itemsOf(args);
    if (isNode(arg)) return itemsOf([arg]);
    if (this.view.selection.length > 0) {
      const selected = itemsOf(this.view.selection);
      if (selected.length > 0) return selected;
    }
    return itemsOf(this.roots);
  }

  private async saveSearch(): Promise<void> {
    const query = this.text.trim();
    if (!query) {
      void vscode.window.showInformationMessage("Search for something first, then save the search.");
      return;
    }
    const list = this.saved();
    const name = await vscode.window.showInputBox({
      title: "Save Search",
      prompt: `A name for ${query}; saved in this workspace`,
      value: suggestedName(list, query),
      validateInput: (value) => (value.trim() ? undefined : "Enter a name"),
    });
    if (!name?.trim()) return;
    await this.ctx.extension.workspaceState.update(SAVED_SEARCHES_KEY, addSaved(list, { name, query }));
    this.refresh();
  }

  private canRun(what: string): boolean {
    if (!this.ctx.trust.isTrusted) {
      void vscode.window.showInformationMessage(`Trust this folder to ${what}.`);
      return false;
    }
    return true;
  }

  private async validate(items: readonly SearchItem[]): Promise<void> {
    if (!this.canRun("validate")) return;
    const batches = validateTargets(items);
    const total = batches.reduce((sum, batch) => sum + batch.files.length, 0);
    if (total === 0) {
      void vscode.window.showInformationMessage("Nothing to validate: no result has a file.");
      return;
    }
    if (total > CONFIRM_VALIDATE) {
      const choice = await vscode.window.showWarningMessage(
        `Validate ${plural(total, "file")}?`,
        { modal: true },
        "Validate",
      );
      if (choice !== "Validate") return;
    }
    // The diagnostics feature puts the findings in Problems; without it, run validate here.
    if ((await vscode.commands.getCommands(true)).includes(VALIDATE_FILE)) {
      const done = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "opentide validate", cancellable: true },
        async (progress, token) => {
          let count = 0;
          for (const file of batches.flatMap((batch) => batch.files)) {
            if (token.isCancellationRequested) break;
            progress.report({ message: `${count + 1} of ${total}`, increment: 100 / total });
            await vscode.commands.executeCommand(VALIDATE_FILE, vscode.Uri.file(file));
            count += 1;
          }
          return count;
        },
      );
      const choice = await vscode.window.showInformationMessage(
        `Validated ${plural(done, "file")}${done < total ? ` of ${total}` : ""}. The findings are in Problems.`,
        "Show Problems",
      );
      if (choice === "Show Problems") await vscode.commands.executeCommand("workbench.actions.view.problems");
      return;
    }
    await this.validateHere(batches, total);
  }

  /** `opentide validate --file …` per folder, when the diagnostics feature is not there to do it. */
  private async validateHere(batches: { folder: string; files: string[] }[], total: number): Promise<void> {
    const tree = await this.ctx.capabilities.ready();
    if (!tree?.hasCommand("validate") || !tree.hasOption("validate", "--file")) {
      void vscode.window.showWarningMessage("This opentide cannot validate single files (validate --file).");
      return;
    }
    let errors = 0;
    let warnings = 0;
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Validating ${plural(total, "file")}…`,
        cancellable: true,
      },
      async (_progress, token) => {
        for (const batch of batches) {
          if (token.isCancellationRequested) return;
          const argv = ["validate", ...batch.files.flatMap((file) => ["--file", file])];
          try {
            const result = await this.ctx.backend.run(batch.folder, argv, { cancellation: token });
            const summary = (result.document.summary ?? {}) as { errors?: unknown; warnings?: unknown };
            if (typeof summary.errors === "number") errors += summary.errors;
            if (typeof summary.warnings === "number") warnings += summary.warnings;
          } catch (error) {
            this.ctx.log.warn(`validate in ${batch.folder}: ${String(error)}`);
          }
        }
      },
    );
    void vscode.window.showInformationMessage(
      `${plural(total, "file")}: ${plural(errors, "error")}, ${plural(warnings, "warning")}.`,
    );
  }

  private async showInGraph(items: readonly SearchItem[]): Promise<void> {
    const target = graphTarget(items);
    if (!target) {
      void vscode.window.showInformationMessage(
        "Nothing to show in the graph: it needs results from the catalogue (opentide info catalog).",
      );
      return;
    }
    await vscode.commands.executeCommand(GRAPH_OPEN, {
      uuids: target.uuids,
      folder: target.folder,
      mode: "focus",
    });
    const note = leftOut(target, "in the catalogue");
    if (note)
      void vscode.window.showInformationMessage(`Showing ${plural(target.uuids.length, "object")}. ${note}`);
  }

  private async previewDeploy(items: readonly SearchItem[]): Promise<void> {
    if (!this.canRun("preview deploys")) return;
    const target = deployTarget(items);
    if (!target) {
      void vscode.window.showInformationMessage("Preview deploy runs on rules; there are none here.");
      return;
    }
    await vscode.commands.executeCommand(DEPLOY_PLAN_OPEN, { uuids: target.uuids, folder: target.folder });
    const note = leftOut(target, "rules");
    if (note)
      void vscode.window.showInformationMessage(`Previewing ${plural(target.uuids.length, "rule")}. ${note}`);
  }
}
