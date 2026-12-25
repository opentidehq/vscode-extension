// A TreeDataProvider over the plain nodes the view models build, and the TreeView around it.
import * as vscode from "vscode";

import { changedNodes, textOf, type TreeNode, uniqueIds, type ViewModel, walk } from "./node";

/** The extension's `images/` folder, where a node's `iconFile` is (set when the feature activates). */
let images: vscode.Uri | undefined;

export function setImagesFolder(folder: vscode.Uri): void {
  images = folder;
}

/** A node's icon: its file icon when it has one, its codicon otherwise. */
export function iconOf(node: TreeNode): vscode.TreeItem["iconPath"] {
  if (node.iconFile && images)
    return {
      light: vscode.Uri.joinPath(images, `${node.iconFile}-light.svg`),
      dark: vscode.Uri.joinPath(images, `${node.iconFile}-dark.svg`),
    };
  if (!node.icon) return undefined;
  return new vscode.ThemeIcon(node.icon, node.iconColor ? new vscode.ThemeColor(node.iconColor) : undefined);
}

export function openTargetUri(node: TreeNode): vscode.Uri | undefined {
  if (!node.open) return undefined;
  if (node.open.uri) return vscode.Uri.parse(node.open.uri);
  return node.open.path ? vscode.Uri.file(node.open.path) : undefined;
}

function markdownOf(text: string, node: TreeNode): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(text, true);
  markdown.supportHtml = node.tooltipHtml === true;
  return markdown;
}

export function toTreeItem(node: TreeNode): vscode.TreeItem {
  const state =
    node.collapsed === "expanded"
      ? vscode.TreeItemCollapsibleState.Expanded
      : node.collapsed === "collapsed"
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None;
  const item = new vscode.TreeItem(node.label, state);
  item.id = node.id;
  if (node.description) item.description = node.description;
  // One made on demand is left out: VS Code then asks for it (`resolveTreeItem`) when the row is hovered.
  if (typeof node.tooltipMarkdown === "string") item.tooltip = markdownOf(node.tooltipMarkdown, node);
  else if (node.tooltip && !node.tooltipMarkdown) item.tooltip = node.tooltip;
  const icon = iconOf(node);
  if (icon) item.iconPath = icon;
  if (node.contextValue) item.contextValue = node.contextValue;
  const uri = openTargetUri(node);
  if (uri && node.decorate !== false) item.resourceUri = uri;
  // The file's decorations (problems, SCM) colour the label; the ThemeIcon stays the icon.
  if (node.command) {
    item.command = {
      command: node.command.command,
      title: node.command.title,
      arguments: [...(node.command.args ?? [])],
    };
  } else if (node.open && uri) {
    item.command = { command: "opentide.sidebar.open", title: "Open", arguments: [node] };
  }
  item.accessibilityInformation = {
    label: [node.label, node.description, textOf(node.spoken)].filter(Boolean).join(", "),
  };
  return item;
}

/** Above this many changed rows a whole-tree refresh is cheaper than one per row. */
const MAX_PARTIAL = 100;

export class NodeTree implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
  private model: ViewModel = { nodes: [] };
  private parents = new Map<string, TreeNode | undefined>();
  /** The latest node of each id: VS Code may hold an older object of an id it has not refreshed. */
  private byId = new Map<string, TreeNode>();
  /**
   * The object of each id VS Code was last handed (getChildren): it finds a refreshed element by
   * identity, and a model rebuilt without changes has new objects it never saw.
   */
  private readonly handed = new Map<string, TreeNode>();
  /** The tooltips made on demand that VS Code holds, by id: it keeps one until its row is refreshed. */
  private readonly tooltips = new Map<string, string>();
  private readonly emitter = new vscode.EventEmitter<TreeNode | TreeNode[] | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  readonly view: vscode.TreeView<TreeNode>;

  /**
   * `title` is the view's name in the manifest. VS Code sends the title along with the description, and one
   * nobody set is empty: a collapsed view that got a description before it was first opened lost its name.
   */
  constructor(viewId: string, title: string) {
    this.view = vscode.window.createTreeView(viewId, {
      treeDataProvider: this,
      showCollapseAll: true,
    });
    this.view.title = title;
  }

  get nodes(): readonly TreeNode[] {
    return this.model.nodes;
  }

  /**
   * Show `model`. Only the rows that changed are refreshed (`onDidChangeTreeData` with those
   * elements), so a catalogue refresh or a diagnostics change does not redraw the whole tree.
   */
  set(model: ViewModel): void {
    const previous = this.model.nodes;
    this.model = { ...model, nodes: uniqueIds(model.nodes) };
    this.parents = new Map();
    this.byId = new Map();
    walk(this.model.nodes, (node, parent) => {
      this.parents.set(node.id, parent);
      this.byId.set(node.id, node);
    });
    if (this.view.message !== model.message) this.view.message = model.message;
    if (this.view.description !== model.description) this.view.description = model.description;
    if (this.view.badge?.value !== model.badge?.value || this.view.badge?.tooltip !== model.badge?.tooltip)
      this.view.badge = model.badge;
    // A row VS Code never drew is read fresh when it is.
    const changed = changedNodes(previous, this.model.nodes, (id) => this.handed.has(id));
    if (changed === "all" || changed.length > MAX_PARTIAL) this.redrawAll();
    else this.redraw([...changed.map((node) => node.id), ...this.staleTooltips()]);
  }

  /** Draw the rows of the files `changed` accepts (absolute paths) again: only their problems changed. */
  redrawFiles(changed: (file: string) => boolean): void {
    const rows = [...this.handed.values()].filter((node) => node.open?.path && changed(node.open.path));
    if (rows.length > MAX_PARTIAL) this.redrawAll();
    else this.redraw([...rows.map((node) => node.id), ...this.staleTooltips()]);
  }

  private redrawAll(): void {
    this.handed.clear();
    this.tooltips.clear();
    this.emitter.fire(undefined);
  }

  private redraw(ids: readonly string[]): void {
    const rows = [...new Set(ids)].map((id) => this.handed.get(id)).filter((n): n is TreeNode => !!n);
    if (rows.length > 0) this.emitter.fire(rows);
  }

  /** The rows whose tooltip, made when they were hovered, would now read otherwise. */
  private staleTooltips(): string[] {
    return [...this.tooltips].flatMap(([id, shown]) =>
      textOf(this.byId.get(id)?.tooltipMarkdown) === shown ? [] : [id],
    );
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    this.tooltips.delete(node.id);
    return toTreeItem(this.byId.get(node.id) ?? node);
  }

  resolveTreeItem(item: vscode.TreeItem, element: TreeNode): vscode.TreeItem {
    const node = this.byId.get(element.id) ?? element;
    if (typeof node.tooltipMarkdown === "function") {
      const text = node.tooltipMarkdown();
      this.tooltips.set(node.id, text);
      item.tooltip = markdownOf(text, node);
    }
    return item;
  }

  getChildren(node?: TreeNode): TreeNode[] {
    const children = node ? ((this.byId.get(node.id) ?? node).children ?? []) : this.model.nodes;
    for (const child of children) this.handed.set(child.id, child);
    return children;
  }

  getParent(node: TreeNode): TreeNode | undefined {
    return this.parents.get(node.id);
  }

  dispose(): void {
    this.view.dispose();
    this.emitter.dispose();
  }
}
