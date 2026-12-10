// What Find Detection and the Search panel both need from VS Code: Problems counts, placeholder counts,
// and opening a result. Glue only.
import * as fs from "node:fs";

import * as vscode from "vscode";

import type { ItemProblems } from "./match";
import { PlaceholderCounts } from "./placeholders";
import { countProblems } from "./present";
import type { SearchItem } from "./searchIndex";

/** One per window: a file is read again only when it changes. */
export const placeholderCounts = new PlaceholderCounts({
  openText: (file) =>
    vscode.workspace.textDocuments
      .find((document) => document.uri.scheme === "file" && document.uri.fsPath === file)
      ?.getText(),
  stamp: (file) => {
    try {
      const stat = fs.statSync(file);
      return `${stat.size}:${stat.mtimeMs}`;
    } catch {
      return undefined;
    }
  },
  read: (file) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
  },
});

/** Problems panel counts per file path. */
export function problemCounts(): Map<string, ItemProblems> {
  const counts = new Map<string, ItemProblems>();
  for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
    if (uri.scheme === "file" && diagnostics.length > 0) counts.set(uri.fsPath, countProblems(diagnostics));
  }
  return counts;
}

/**
 * An item's problems from `counts`; with `placeholders`, also the file's own `# opentide:placeholder`
 * lines (`has:placeholders` counts those, not only lint's findings).
 */
export function problemsOf(
  counts: ReadonlyMap<string, ItemProblems>,
  item: SearchItem,
  placeholders: boolean,
): ItemProblems | undefined {
  if (!item.filePath) return undefined;
  const file = vscode.Uri.file(item.filePath).fsPath;
  const counted = counts.get(file);
  if (!placeholders) return counted;
  const found = Math.max(counted?.placeholders ?? 0, placeholderCounts.count(file));
  return { errors: counted?.errors ?? 0, warnings: counted?.warnings ?? 0, placeholders: found };
}

export async function openItem(item: SearchItem, side: boolean): Promise<void> {
  const uri = item.filePath
    ? vscode.Uri.file(item.filePath)
    : item.uri
      ? vscode.Uri.parse(item.uri)
      : undefined;
  if (!uri) return;
  const line = Math.max(0, item.line - 1);
  const character = item.character ?? 0;
  await vscode.window.showTextDocument(uri, {
    selection: new vscode.Range(line, character, line, character),
    preview: !side,
    ...(side ? { viewColumn: vscode.ViewColumn.Beside } : {}),
  });
}
