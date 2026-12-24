// The sidebar's `when` clause keys. Each is a message to the window, and the views set theirs at every
// render, so only a value that changed is sent.
import * as vscode from "vscode";

const sent = new Map<string, unknown>();

export function setContext(key: string, value: string | number | boolean | undefined): void {
  if (sent.has(key) && sent.get(key) === value) return;
  sent.set(key, value);
  void vscode.commands.executeCommand("setContext", key, value);
}
