// The status bar text, as pure functions. vscode-free.
import type { RepoPin } from "./runtime/pins";
import { ENGINE_STATUS, type Runtime, runtimeOrigin } from "./runtime/types";

export interface ProblemCounts {
  readonly errors: number;
  readonly warnings: number;
}

export interface StatusModel {
  readonly runtime: Runtime | undefined;
  readonly resolving: boolean;
  readonly pin: RepoPin | undefined;
  readonly counts: ProblemCounts;
  readonly trusted: boolean;
  /** The warm backend (`opentide serve`) is running. */
  readonly serve?: boolean;
}

/** The repository's pin, when the opentide that runs is another version. */
export function pinMismatch(model: Pick<StatusModel, "pin" | "runtime">): RepoPin | undefined {
  return model.pin && model.runtime?.kind === "opentide" && model.pin.version !== model.runtime.version
    ? model.pin
    : undefined;
}

/**
 * `$(shield) opentide`, and more only when there is something to act on: `$(shield) opentide 0.21.0 · repo
 * pins 0.20.1`. VS Code counts the problems itself, a few pixels away; the version is in the tooltip.
 */
export function statusText(model: StatusModel): string {
  if (!model.runtime)
    return model.resolving ? "$(loading~spin) opentide" : "$(error) opentide is not running";
  if (model.runtime.kind === "engine") return `$(shield) ${ENGINE_STATUS}`;
  const pin = pinMismatch(model);
  return pin
    ? `$(shield) opentide ${model.runtime.version} · repo pins ${pin.version}`
    : "$(shield) opentide";
}

export function sumCounts(sources: Iterable<ProblemCounts>): ProblemCounts {
  let errors = 0;
  let warnings = 0;
  for (const counts of sources) {
    errors += counts.errors;
    warnings += counts.warnings;
  }
  return { errors, warnings };
}

/** "2 errors, 5 warnings", "No problems". */
export function problemsText(counts: ProblemCounts): string {
  const part = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (counts.errors === 0 && counts.warnings === 0) return "No problems";
  return [
    counts.errors ? part(counts.errors, "error") : "",
    counts.warnings ? part(counts.warnings, "warning") : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** What a screen reader says for the item: "opentide 0.21.0, bundled with the extension, 2 errors, 5 warnings". */
export function statusLabel(model: StatusModel): string {
  if (!model.runtime) return model.resolving ? "opentide: starting" : "opentide is not running";
  const parts = [
    model.runtime.kind === "engine"
      ? `${ENGINE_STATUS}, engine ${model.runtime.version}`
      : `opentide ${model.runtime.version}, ${runtimeOrigin(model.runtime)}`,
  ];
  if (model.counts.errors || model.counts.warnings) parts.push(problemsText(model.counts));
  const pin = pinMismatch(model);
  if (pin) parts.push(`the repository pins ${pin.version}`);
  return parts.join(", ");
}

/** What answers commands, for the language status. */
export function serveText(model: Pick<StatusModel, "serve" | "runtime" | "trusted">): string {
  if (!model.runtime) return "No backend: no runtime";
  if (!model.trusted || model.runtime.restricted)
    return "No backend in Restricted Mode: only the language server runs";
  if (model.runtime.kind !== "opentide")
    return "No backend: commands, validate, deploy and query need opentide";
  return model.serve
    ? "Warm backend: `opentide serve` answers commands"
    : "Backend: one opentide process per command";
}

/** A status menu entry; its `order` also picks its section. */
export interface MenuEntryLike {
  readonly order?: number;
  /** Whether the entry can do anything now; an entry without one always can. */
  when?(): boolean;
}

/** The menu's sections, by the order their entries start at. */
const MENU_SECTIONS: readonly { readonly label: string; readonly from: number }[] = [
  { label: "Write and check", from: 0 },
  { label: "Explore", from: 30 },
  { label: "Query and deploy", from: 60 },
  { label: "opentide", from: 100 },
];

/** The menu's entries that can do something, in sections, each in order. */
export function menuSections<T extends MenuEntryLike>(items: readonly T[]): { label: string; items: T[] }[] {
  const orderOf = (item: T): number => item.order ?? 0;
  const sorted = items.filter((item) => item.when?.() ?? true).sort((a, b) => orderOf(a) - orderOf(b));
  return MENU_SECTIONS.map(({ label, from }, i) => {
    const to = MENU_SECTIONS[i + 1]?.from ?? Number.POSITIVE_INFINITY;
    return { label, items: sorted.filter((item) => orderOf(item) >= from && orderOf(item) < to) };
  }).filter((section) => section.items.length > 0);
}
