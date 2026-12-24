// The Search panel (SPEC §10.3, level 3): a tree in the opentide sidebar with the query's facets and
// counts, its results by type, and the saved searches. Glue only: the nodes are panel.ts, the saved list
// saved.ts. Its actions hand over to the diagnostics, graph and deploy-plan features' commands.
import * as vscode from "vscode";

import { objectIcon } from "../../core/catalog/objectIcons";
import type { FeatureContext } from "../../core/context";
import { spoken } from "../../core/spoken";
import { openItem, problemCounts, problemsOf } from "./glue";
import { type ItemProblems, type SearchOutcome, search } from "./match";
import {
  actionNodes,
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
  Stale,
  toggleFacet,
  type ValidatePlan,
  validatePlan,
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
  private outcome: SearchOutcome | undefined;
  private readonly problems = new Stale(problemCounts);
  private box: vscode.InputBox | undefined;
  /** The view shows once a search was opened in it, and in the next window while it holds a query. */
  private open: boolean;
  private readonly settledWindow: SettledWindow;
  private diagnosticsTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly ctx: FeatureContext,
    private readonly indexCache: IndexCache,
    private readonly unreviewed: UnreviewedCache,
  ) {
    const stored = ctx.extension.workspaceState.get<unknown>(PANEL_QUERY_KEY);
    this.text = typeof stored === "string" ? stored : "";
    this.open = this.text.trim() !== "";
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
      // Always mark the counts stale (an empty query now is a `has:errors` one later); redraw only
      // when there is a query to redraw.
      vscode.languages.onDidChangeDiagnostics(() => {
        this.problems.invalidate();
        if (!this.text.trim()) return;
        if (this.diagnosticsTimer) clearTimeout(this.diagnosticsTimer);
        this.diagnosticsTimer = setTimeout(() => this.refresh(), 300);
      }),
    );
    void this.setContext();
    this.registerCommands();
  }

  dispose(): void {
    if (this.diagnosticsTimer) clearTimeout(this.diagnosticsTimer);
    this.settledWindow.dispose();
    this.box?.dispose();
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
    const counts = this.problems.get();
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
      return this.compute();
    }
    switch (node.kind) {
      case "facets":
      case "group":
      case "savedSearches":
        return [...node.children];
      case "facet":
        return node.more > 0
          ? [
              ...node.children,
              {
                kind: "notice",
                id: `more:facet:${node.key}`,
                icon: "ellipsis",
                label: `${node.more.toLocaleString("en-US")} more`,
                detail: "Only the most frequent values are listed; narrow the search to see the others.",
              },
            ]
          : [...node.children];
      default:
        return [];
    }
  }

  getTreeItem(node: PanelNode): vscode.TreeItem {
    const item = this.treeItem(node);
    item.id = nodeId(node);
    return spoken(item);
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
        if (node.more > 0)
          item.tooltip = `The ${node.children.length} most frequent values; ${node.more} more not listed.`;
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
        item.iconPath = this.typeIcon(node.type);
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

  /** The type's own drawing, or its codicon for a type without one. */
  private typeIcon(type: string): vscode.TreeItem["iconPath"] {
    const icon = objectIcon(type);
    if (!icon.file) return new vscode.ThemeIcon(icon.codicon, new vscode.ThemeColor(icon.themeColor));
    const images = vscode.Uri.joinPath(this.ctx.extension.extensionUri, "images");
    return {
      light: vscode.Uri.joinPath(images, `${icon.file}-light.svg`),
      dark: vscode.Uri.joinPath(images, `${icon.file}-dark.svg`),
    };
  }

  private resultItem(node: Extract<PanelNode, { kind: "result" }>): vscode.TreeItem {
    const { item: result, problems } = node;
    const item = new vscode.TreeItem(result.name, vscode.TreeItemCollapsibleState.None);
    item.description = node.description;
    if (result.loadError || problems?.errors)
      item.iconPath = new vscode.ThemeIcon("error", new vscode.ThemeColor("problemsErrorIcon.foreground"));
    else if (problems?.warnings)
      item.iconPath = new vscode.ThemeIcon(
        "warning",
        new vscode.ThemeColor("problemsWarningIcon.foreground"),
      );
    else item.iconPath = this.typeIcon(result.type);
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
    if (this.box && this.box.value !== text) this.box.value = text;
    this.refresh();
  }

  /** On an opentide without a catalogue yet, ask again once the language server runs (once per opening). */
  private askCatalogue(): void {
    for (const folder of this.folders()) {
      const state = this.ctx.catalog.get(folder);
      if (state.status === "unavailable" && !state.symbols && this.ctx.client.current)
        void this.ctx.catalog.refresh(folder, { immediate: true });
    }
  }

  private async setContext(): Promise<void> {
    await Promise.all([
      vscode.commands.executeCommand("setContext", "opentide.search.hasQuery", this.text.trim() !== ""),
      vscode.commands.executeCommand("setContext", "opentide.search.panelOpen", this.open),
    ]);
  }

  /**
   * Type the query, the results following as you type. The query typed stays when the box closes, however
   * it closes (VS Code does not say whether Escape or a click elsewhere closed it); Clear Search empties it.
   * A second call shows the open box again.
   */
  private editQuery(): void {
    this.askCatalogue();
    if (this.box) {
      this.box.show();
      return;
    }
    const box = vscode.window.createInputBox();
    this.box = box;
    box.title = "Search Panel";
    box.prompt = "Name, or filters: t:T1003 p:sentinel s:production tactic:credential-access has:errors";
    box.placeholder = "Search the catalogue";
    box.value = this.text;
    box.onDidChangeValue((value) => {
      if (value !== this.text) this.setQuery(value);
    });
    box.onDidAccept(() => box.hide());
    box.onDidHide(() => {
      if (this.box === box) this.box = undefined;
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
      this.askCatalogue();
      this.open = true;
      // The view is there only once the key is set, and focusing a view that is not does nothing.
      await this.setContext();
      await vscode.commands.executeCommand(`${PANEL_VIEW}.focus`);
      if (typeof query !== "string" && !this.text.trim()) this.editQuery();
      // The query shown (integration tests read it).
      return { query: this.text };
    });
    command("opentide.search.editQuery", () => this.editQuery());
    command("opentide.search.clearQuery", () => this.setQuery(""));
    command("opentide.search.closePanel", () => {
      this.open = false;
      this.setQuery("");
    });
    command("opentide.search.refreshPanel", () => {
      this.unreviewed.clear();
      this.problems.invalidate();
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

  /**
   * What an action runs on: from a context menu, the nodes it was given; from the view title or the
   * palette, every result of the query, searched now (the tree may be collapsed and never drawn).
   */
  private targets(arg: unknown, args: unknown): SearchItem[] {
    return itemsOf(actionNodes(arg, args) ?? this.compute());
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
    const skip = await this.unsaved(batches.flatMap((batch) => batch.files));
    if (!skip) return;
    const tree = await this.ctx.capabilities.ready();
    const perFile = tree?.hasOption("validate", "--file") ?? false;
    // The diagnostics feature puts the findings in Problems; without it, run validate here.
    if (!(await vscode.commands.getCommands(true)).includes(VALIDATE_FILE)) {
      await this.validateHere(validatePlan(batches, { perFile: false, skip }), perFile);
      return;
    }
    const plan = validatePlan(batches, { perFile, skip });
    const skipped = plan.skipped.length > 0 ? ` Skipped ${plural(plan.skipped.length, "unsaved file")}.` : "";
    if (plan.runs.length === 0) {
      void vscode.window.showInformationMessage(`Nothing validated.${skipped}`);
      return;
    }
    const done = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "opentide validate", cancellable: true },
      async (progress, token) => {
        let count = 0;
        for (const run of plan.runs) {
          if (token.isCancellationRequested) break;
          progress.report({
            message: `${count + 1} of ${plan.files}`,
            increment: (100 * run.files.length) / plan.files,
          });
          // Without `--file`, validating one of the folder's files validates the whole folder.
          const [file] = run.files;
          if (file) await vscode.commands.executeCommand(VALIDATE_FILE, vscode.Uri.file(file));
          count += run.files.length;
        }
        return count;
      },
    );
    const choice = await vscode.window.showInformationMessage(
      `Validated ${plural(done, "file")}${done < plan.files ? ` of ${plan.files}` : ""}.${skipped} The findings are in Problems.`,
      "Show Problems",
    );
    if (choice === "Show Problems") await vscode.commands.executeCommand("workbench.actions.view.problems");
  }

  /**
   * opentide validates the saved files: with unsaved edits among `files`, ask to save them or skip them.
   * The files to skip (none when saved), or undefined to stop.
   */
  private async unsaved(files: readonly string[]): Promise<ReadonlySet<string> | undefined> {
    const wanted = new Set(files.map((file) => vscode.Uri.file(file).fsPath));
    const dirty = vscode.workspace.textDocuments.filter(
      (document) => document.isDirty && document.uri.scheme === "file" && wanted.has(document.uri.fsPath),
    );
    if (dirty.length === 0) return new Set();
    const save = "Save and Validate";
    const skip = "Skip Unsaved";
    const answer = await vscode.window.showWarningMessage(
      `${plural(dirty.length, "file")} to validate ${dirty.length === 1 ? "has" : "have"} unsaved edits; opentide validates the saved file.`,
      save,
      skip,
    );
    if (answer === skip) {
      const paths = new Set(dirty.map((document) => document.uri.fsPath));
      return new Set(files.filter((file) => paths.has(vscode.Uri.file(file).fsPath)));
    }
    if (answer !== save) return undefined;
    for (const document of dirty) if (!(await document.save())) return undefined;
    return new Set();
  }

  /**
   * One `opentide validate` per folder (`--file …` when this opentide has it, else the whole folder), when
   * the diagnostics feature is not there to do it.
   */
  private async validateHere(plan: ValidatePlan, perFile: boolean): Promise<void> {
    const tree = await this.ctx.capabilities.ready();
    if (!tree?.hasCommand("validate")) {
      void vscode.window.showWarningMessage("This opentide has no validate command.");
      return;
    }
    const total = plan.files;
    let errors = 0;
    let warnings = 0;
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Validating ${plural(total, "file")}…`,
        cancellable: true,
      },
      async (_progress, token) => {
        for (const batch of plan.runs) {
          if (token.isCancellationRequested) return;
          const argv = ["validate", ...(perFile ? batch.files.flatMap((file) => ["--file", file]) : [])];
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
