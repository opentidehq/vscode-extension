// Whether the extension asks the language server for the diagnostics of the workspace's closed files
// (`workspace/diagnostic`). vscode-free.
//
// vscode-languageclient pulls them again 2 s after every answer, and an opentide older than 1.0.0rc3 re-analyses every
// closed file on the thread that answers completions: 3 s stalls on Ctrl+Space at 1,200 objects (PyPI 0.28.1), 0.45-0.85 s
// on rc.2 (opentide#1744, fixed in rc.3). For those servers the extension does not pull, and the problems of closed files
// leave the Problems panel (the open files' stay: they are pushed or pulled per document).
import { atLeast, isUntaggedDevBuild } from "./version";

/** `opentide.diagnostics.workspacePull`. */
export type WorkspacePull = "auto" | "always" | "never";

/** The first opentide whose language server does not re-analyse closed files on each workspace pull (opentide#1744). */
export const FIXED_WORKSPACE_PULL_VERSION = "1.0.0rc3";

export function workspacePullSetting(value: unknown): WorkspacePull {
  return value === "always" || value === "never" ? value : "auto";
}

/** Whether a server of `version` is older than the fix. An untagged dev build says nothing about its age: not older. */
export function workspacePullIsSlow(version: string): boolean {
  return !isUntaggedDevBuild(version) && !atLeast(version, FIXED_WORKSPACE_PULL_VERSION);
}

/** Whether to answer `workspace/diagnostic` with nothing instead of asking the server. */
export function skipWorkspacePull(setting: WorkspacePull, serverVersion: string | undefined): boolean {
  if (setting === "never") return true;
  if (setting === "always") return false;
  return serverVersion !== undefined && workspacePullIsSlow(serverVersion);
}

/** The first opentide whose language server holds `workspace/diagnostic` until it has something new to say. */
export const HOLDS_WORKSPACE_PULL_VERSION = "1.6.0";

/** Whether the language server of an installed opentide holds the question itself (`holdWorkspaceDiagnostics`). */
export function holdsWorkspacePull(version: string): boolean {
  return isUntaggedDevBuild(version) || atLeast(version, HOLDS_WORKSPACE_PULL_VERSION);
}

/** `opentide.diagnostics.notes`: which files' notes (information and hints) the Problems panel lists. */
export type NotesSetting = "openFiles" | "allFiles";

export function notesSetting(value: unknown): NotesSetting {
  return value === "allFiles" ? value : "openFiles";
}

/** `vscode.DiagnosticSeverity.Information` and `Hint`: advice, which fails no check. */
export const isNote = (severity: number): boolean => severity >= 2;

interface FileReport {
  readonly kind: string;
  readonly items?: readonly { readonly severity: number }[];
}

/**
 * A chunk of `workspace/diagnostic`, which is about closed files, without their notes: a repository has
 * hundreds, and the errors and warnings to fix are lost among them. The language client drops the reports of
 * open files itself, so theirs may be cut here too.
 */
export function withoutNotes<T extends { readonly items: readonly FileReport[] }>(chunk: T): T {
  return {
    ...chunk,
    items: chunk.items.map((report) =>
      report.kind === "full" && report.items
        ? { ...report, items: report.items.filter((item) => !isNote(item.severity)) }
        : report,
    ),
  };
}

/**
 * A chunk of `workspace/diagnostic` in which a file with no problem, that shows none, is `unChanged`. The language
 * client writes every full report to the Problems panel, one file at a time: thousands of empty lists over nothing,
 * each announced to every extension. An unchanged report only has it remember the file's result.
 */
export function withoutEmptyWrites<
  T extends { readonly items: readonly (FileReport & { readonly uri: unknown })[] },
>(chunk: T, showsProblems: (uri: T["items"][number]["uri"]) => boolean): T {
  return {
    ...chunk,
    items: chunk.items.map((report) => {
      if (report.kind !== "full" || (report.items?.length ?? 0) > 0 || showsProblems(report.uri))
        return report;
      const { items: _none, ...rest } = report;
      return { ...rest, kind: "unChanged" };
    }),
  };
}
