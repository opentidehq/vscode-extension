// NodeTree against the vscode stub: which elements a refresh names.
import * as assert from "node:assert/strict";

import * as vscode from "vscode";

import type { TreeNode } from "../../../src/features/sidebar/node";
import { iconOf, NodeTree, setImagesFolder } from "../../../src/features/sidebar/tree";

const node = (id: string, extra: Partial<TreeNode> = {}): TreeNode => ({ id, label: id, ...extra });
const model = (child: Partial<TreeNode> = {}) => ({
  nodes: [node("a", { collapsed: "expanded", children: [node("a/1", child), node("a/2")] }), node("b")],
});

describe("NodeTree refreshes", () => {
  let tree: NodeTree;
  let fired: (TreeNode | TreeNode[] | undefined)[];

  beforeEach(() => {
    tree = new NodeTree("test.view", "Test");
    fired = [];
    tree.onDidChangeTreeData((e) => fired.push(e));
  });
  afterEach(() => tree.dispose());

  it("names a changed row as the object VS Code was handed, though the model was rebuilt since", () => {
    tree.set(model());
    const [a] = tree.getChildren();
    assert.ok(a);
    const handed = tree.getChildren(a)[0];
    // A rebuild with nothing changed: new objects VS Code never saw, and no refresh.
    tree.set(model());
    assert.equal(fired.length, 1);
    assert.equal(fired[0], undefined);
    tree.set(model({ description: "2 errors" }));
    assert.equal(fired.length, 2);
    const refreshed = fired[1];
    assert.ok(Array.isArray(refreshed));
    assert.equal(refreshed.length, 1);
    assert.equal(refreshed[0], handed);
    // VS Code then reads that element's row: the latest one, by id.
    assert.ok(handed);
    assert.equal(tree.getTreeItem(handed).description, "2 errors");
  });

  it("refreshes a row whose decorations change", () => {
    tree.set(model());
    const [a] = tree.getChildren();
    assert.ok(a);
    tree.getChildren(a);
    tree.set(model({ open: { path: "/ws/r.yaml", line: 0 } }));
    tree.set(model({ open: { path: "/ws/r.yaml", line: 0 }, decorate: false }));
    assert.equal(fired.length, 3);
    assert.ok(tree.getTreeItem(tree.getChildren(a)[0] ?? a).resourceUri === undefined);
  });

  it("redraws only the rows of the files whose problems changed", () => {
    const rows = (errors: number) => ({
      nodes: [
        node("a", {
          collapsed: "expanded",
          children: [
            node("a/1", { open: { path: "/ws/1.yaml", line: 0 }, spoken: () => `${errors} errors` }),
            node("a/2", { open: { path: "/ws/2.yaml", line: 0 } }),
          ],
        }),
      ],
    });
    tree.set(rows(2));
    const [a] = tree.getChildren();
    assert.ok(a);
    // Not drawn yet: it is read when it is.
    tree.redrawFiles((file) => file === "/ws/1.yaml");
    assert.equal(fired.length, 1);
    const [first] = tree.getChildren(a);
    assert.ok(first);
    assert.match(tree.getTreeItem(first).accessibilityInformation?.label ?? "", /2 errors/);
    tree.redrawFiles((file) => file === "/ws/1.yaml");
    assert.deepEqual(fired.slice(1), [[first]]);
    tree.redrawFiles(() => false);
    assert.equal(fired.length, 2);
  });

  it("makes a tooltip when its row is hovered, and redraws the row once the tooltip would read otherwise", () => {
    let made = 0;
    let text = "2 rules";
    const lazy = () =>
      model({
        tooltipMarkdown: () => {
          made += 1;
          return text;
        },
      });
    tree.set(lazy());
    const [a] = tree.getChildren();
    assert.ok(a);
    const [row, other] = tree.getChildren(a);
    assert.ok(row && other);
    const item = tree.getTreeItem(row);
    assert.equal(item.tooltip, undefined);
    assert.equal(made, 0);
    assert.equal((tree.resolveTreeItem(item, row).tooltip as vscode.MarkdownString).value, "2 rules");
    // A row without one is left to VS Code.
    assert.equal(tree.resolveTreeItem(tree.getTreeItem(other), other).tooltip, undefined);
    tree.set(lazy());
    assert.equal(fired.length, 1);
    text = "3 rules";
    tree.set(lazy());
    assert.deepEqual(fired.slice(1), [[row]]);
    // VS Code reads the row again, and asks for the tooltip at the next hover: nothing more to redraw.
    tree.getTreeItem(row);
    text = "4 rules";
    tree.set(lazy());
    assert.equal(fired.length, 2);
  });

  it("refreshes the whole tree when its top level changes", () => {
    tree.set(model());
    tree.set({ nodes: [node("b")] });
    assert.deepEqual(fired, [undefined, undefined]);
  });
});

describe("NodeTree icons", () => {
  it("draws a node's file icon, light and dark, from the extension's images folder, else its codicon", () => {
    const rule = node("r", { icon: "opentide-rule", iconColor: "charts.green", iconFile: "objects/rule" });
    setImagesFolder(vscode.Uri.file("/ext/images"));
    const icon = iconOf(rule) as { light: vscode.Uri; dark: vscode.Uri };
    assert.equal(icon.light.path, "/ext/images/objects/rule-light.svg");
    assert.equal(icon.dark.path, "/ext/images/objects/rule-dark.svg");
    const codicon = iconOf(node("g", { icon: "folder" }));
    assert.ok(codicon instanceof vscode.ThemeIcon);
    assert.equal(codicon.id, "folder");
    assert.equal(iconOf(node("plain")), undefined);
  });
});
