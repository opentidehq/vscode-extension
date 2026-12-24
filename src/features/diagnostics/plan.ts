// When validate and lint run, with which argv, and the one-finding-one-squiggle rule. vscode-free.
import type { Severity } from "./findings";

export type OnSave = "file" | "workspace" | "off";

export interface SaveSettings {
  /** `opentide.validate.onSave`. */
  readonly validateOnSave: OnSave;
  /** `opentide.lint.onSave` (`file` or `off`). */
  readonly lintOnSave: "file" | "off";
  /** `opentide.lint.withValidate`: lint the workspace whenever the workspace is validated. */
  readonly lintWithValidate: boolean;
}

export interface SaveTarget {
  /** An object file (YAML under an object folder). */
  readonly isObject: boolean;
  /** A configuration file under `.opentide/configurations/`. */
  readonly isConfiguration: boolean;
}

export interface Features {
  readonly validateFile: boolean;
  readonly lintFile: boolean;
}

export interface SavePlan {
  readonly validate?: "file" | "workspace";
  readonly lint?: "file" | "workspace";
}

/**
 * What a save runs (SPEC §6 "Sources"). An object file is validated alone (`validate --file`) and
 * linted alone when the CLI has `lint --file`; a configuration file affects every object, so it
 * validates the workspace. Lint without `--file` runs on demand only, or with workspace validation.
 */
export function planSave(target: SaveTarget, settings: SaveSettings, features: Features): SavePlan {
  if (!target.isObject && !target.isConfiguration) return {};
  let validate: SavePlan["validate"];
  if (settings.validateOnSave === "workspace") validate = "workspace";
  else if (settings.validateOnSave === "file")
    validate = target.isObject && features.validateFile ? "file" : "workspace";
  let lint: SavePlan["lint"];
  if (validate === "workspace" && settings.lintWithValidate) lint = "workspace";
  else if (settings.lintOnSave === "file" && target.isObject && features.lintFile) lint = "file";
  return { ...(validate ? { validate } : {}), ...(lint ? { lint } : {}) };
}

/**
 * What one batch of saves in a folder runs: its object files, and whether a configuration file was among
 * them. A configuration file validates the workspace, which covers the object files, and brings the
 * workspace lint `opentide.lint.withValidate` asks for; without that, the object files are still linted
 * one by one.
 */
export function planSaveBatch(
  batch: { readonly objects: number; readonly configuration: boolean },
  settings: SaveSettings,
  features: Features,
): SavePlan {
  const forObjects = planSave({ isObject: batch.objects > 0, isConfiguration: false }, settings, features);
  if (!batch.configuration) return forObjects;
  const forConfiguration = planSave({ isObject: false, isConfiguration: true }, settings, features);
  const lint = forConfiguration.lint ?? forObjects.lint;
  return {
    ...(forConfiguration.validate ? { validate: forConfiguration.validate } : {}),
    ...(lint ? { lint } : {}),
  };
}

export function validateArgv(files?: readonly string[]): string[] {
  return ["validate", ...(files ?? []).flatMap((file) => ["--file", file])];
}

export function lintArgv(files?: readonly string[]): string[] {
  return ["lint", ...(files ?? []).flatMap((file) => ["--file", file])];
}

/** A diagnostic's code as text (`code` may be a string, a number or `{ value, target }`). */
export function codeText(code: unknown): string | undefined {
  if (typeof code === "string") return code;
  if (typeof code === "number") return String(code);
  if (code && typeof code === "object" && "value" in code)
    return codeText((code as { value: unknown }).value);
  return undefined;
}

/** The dedupe key: code and 0-based start line (the file is the collection's key). */
export function dedupeKey(code: string, line0: number): string {
  return `${code}\u0000${line0}`;
}

/**
 * The server diagnostics that report the same finding as a validate or lint one on `line0`: a list of
 * alternatives, each a set of dedupe keys that must all be there. The first is the finding's own code;
 * the others are the codes the language server gives the same check (engine 0.9.1 against opentide
 * 0.21.0's lint, #46): `filename_mismatch` is `filename_slug`, and `metadata_recommended` ("Recommended
 * metadata missing: author, organisation") is one `missing_<key>` per key it names.
 */
export function serverKeys(code: string, line0: number, message = ""): string[][] {
  const out = [[dedupeKey(code, line0)]];
  if (code === "filename_mismatch") out.push([dedupeKey("filename_slug", line0)]);
  if (code === "metadata_recommended") {
    const keys = /missing:\s*(.+?)\s*$/i
      .exec(message.split("\n")[0] ?? "")?.[1]
      ?.split(",")
      .map((key) => key.trim())
      .filter((key) => /^[a-z_]+$/.test(key));
    if (keys?.length) out.push(keys.map((key) => dedupeKey(`missing_${key}`, line0)));
  }
  return out;
}

/** Whether the server reports it: one alternative of `serverKeys` is there in full. */
export function reportedByServer(
  alternatives: string | readonly (readonly string[])[],
  server: ReadonlySet<string>,
): boolean {
  const sets = typeof alternatives === "string" ? [[alternatives]] : alternatives;
  return sets.some((keys) => keys.length > 0 && keys.every((key) => server.has(key)));
}

/**
 * The validate or lint finding the dedupe dropped for the server diagnostic `serverKey`, when it has a
 * fix: the server's diagnostic is the one shown, so the fix goes on it (#45: validate's "did you mean"
 * replacement for vocab_unknown, which the server's own diagnostic lacks).
 */
export function droppedFixFor<
  T extends {
    readonly alternatives: readonly (readonly string[])[];
    readonly finding: { readonly fix: unknown };
  },
>(rendered: readonly T[], shown: readonly T[], serverKey: string): T | undefined {
  return rendered.find(
    (item) =>
      item.finding.fix != null &&
      !shown.includes(item) &&
      item.alternatives.some((keys) => keys.includes(serverKey)),
  );
}

/** Drop the items the language server already reports (same code, or its alias, on the same start line). */
export function withoutDuplicates<T>(
  items: readonly T[],
  keyOf: (item: T) => string | readonly (readonly string[])[],
  serverKeys: ReadonlySet<string>,
): T[] {
  return items.filter((item) => !reportedByServer(keyOf(item), serverKeys));
}

export interface Counts {
  errors: number;
  warnings: number;
}

/** Errors and warnings; information and hints are shown but not counted (SPEC §6 rule 8). */
export function countSeverities(severities: Iterable<Severity>): Counts {
  const counts = { errors: 0, warnings: 0 };
  for (const severity of severities) {
    if (severity === "error") counts.errors++;
    else if (severity === "warning") counts.warnings++;
  }
  return counts;
}

/**
 * The problems of every file, by URI, and their sum. An edit changes one file's, and a repository has thousands: only
 * the files a change names are counted again.
 */
export class FileCounts {
  private readonly files = new Map<string, Counts>();
  /** Undefined until the first `total`, which counts every file. */
  private changed: Set<string> | undefined;
  private sum: Counts = { errors: 0, warnings: 0 };

  /** The problems of these files changed. */
  stale(uris: Iterable<string>): void {
    for (const uri of uris) this.changed?.add(uri);
  }

  /** The sum now. `count` counts a file, `all` every file that has problems. */
  total(count: (uri: string) => Counts, all: () => Iterable<readonly [string, Counts]>): Counts {
    if (this.changed) for (const uri of this.changed) this.set(uri, count(uri));
    else for (const [uri, counts] of all()) this.set(uri, counts);
    this.changed = new Set();
    return { ...this.sum };
  }

  private set(uri: string, next: Counts): void {
    const old = this.files.get(uri);
    this.sum = {
      errors: this.sum.errors - (old?.errors ?? 0) + next.errors,
      warnings: this.sum.warnings - (old?.warnings ?? 0) + next.warnings,
    };
    if (next.errors + next.warnings > 0) this.files.set(uri, next);
    else this.files.delete(uri);
  }
}

/**
 * Whether a collection already shows `next` for a file; a file it was never given shows nothing. VS Code announces
 * every write, also one that changes nothing, and each announcement compares again: a write of nothing over nothing
 * would go round for ever.
 */
export function showsSame(
  previous: { readonly items: readonly unknown[]; readonly signature: string } | undefined,
  next: { readonly items: readonly unknown[]; readonly signature: string },
): boolean {
  return (
    (previous?.signature ?? "") === next.signature && (previous?.items.length ?? 0) === next.items.length
  );
}

/** `✗ 2 errors · ! 1 warning in 1 file`, or `No problems`. */
export function summaryText(counts: Counts, files: number): string {
  if (counts.errors === 0 && counts.warnings === 0) return "No problems";
  const parts: string[] = [];
  if (counts.errors > 0) parts.push(`${counts.errors} ${counts.errors === 1 ? "error" : "errors"}`);
  if (counts.warnings > 0) parts.push(`${counts.warnings} ${counts.warnings === 1 ? "warning" : "warnings"}`);
  return `${parts.join(", ")} in ${files} ${files === 1 ? "file" : "files"}`;
}

/** `270 notes`: what the Problems panel leaves out for the files that are not open. */
export function hiddenNotesText(notes: number): string {
  return notes === 1
    ? "1 note shows in its file when you open it"
    : `${notes} notes show in their files when you open them`;
}

interface Pos {
  readonly line: number;
  readonly character: number;
}

const before = (a: Pos, b: Pos): boolean =>
  a.line < b.line || (a.line === b.line && a.character < b.character);

/** The edits that can go into one workspace edit: the first of any overlapping ones wins. */
export function nonOverlapping<T extends { readonly range: { readonly start: Pos; readonly end: Pos } }>(
  edits: readonly T[],
): T[] {
  const kept: T[] = [];
  for (const edit of edits) {
    const clash = kept.some(
      (other) => before(edit.range.start, other.range.end) && before(other.range.start, edit.range.end),
    );
    const same = kept.some(
      (other) =>
        other.range.start.line === edit.range.start.line &&
        other.range.start.character === edit.range.start.character &&
        other.range.end.line === edit.range.end.line &&
        other.range.end.character === edit.range.end.character,
    );
    if (!clash && !same) kept.push(edit);
  }
  return kept;
}

interface PositionLike {
  readonly line: number;
  readonly character: number;
}
interface RangeLike {
  readonly start: PositionLike;
  readonly end: PositionLike;
}

/** What a rendered diagnostic shows, in the shape `vscode.Diagnostic` has. */
export interface ShownItem {
  readonly key: string;
  readonly diagnostic: {
    readonly message: string;
    readonly severity: number;
    readonly range: RangeLike;
    readonly relatedInformation?: readonly {
      readonly message: string;
      readonly location: { readonly uri: { toString(): string }; readonly range: RangeLike };
    }[];
  };
  readonly finding: { readonly fix: unknown };
}

const rangeText = (range: RangeLike) =>
  `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;

/**
 * Everything a collection entry shows (message, severity, range, related locations) and the quick fix
 * it offers. Two renders with the same signature need no collection update; any other difference does
 * (a `lint.toml` severity change keeps code, line and message alike).
 */
export function itemSignature(item: ShownItem): string {
  const related = (item.diagnostic.relatedInformation ?? [])
    .map((info) => `${info.location.uri.toString()}@${rangeText(info.location.range)}:${info.message}`)
    .join("\u0003");
  return [
    item.key,
    item.diagnostic.message,
    String(item.diagnostic.severity),
    rangeText(item.diagnostic.range),
    related,
    JSON.stringify(item.finding.fix ?? null),
  ].join("\u0001");
}
