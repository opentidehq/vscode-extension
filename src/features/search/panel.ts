// The Search panel (SPEC §10.3, level 3): the quick search's query with facets and counts, results
// grouped by type, saved searches, and what an action on many results runs on. vscode-free: the glue
// (panelView.ts) turns these nodes into TreeItems and the targets into other features' commands.
import type { ItemProblems, SearchOutcome } from "./match";
import { facets } from "./match";
import { describeItem, present } from "./present";
import { type FilterKey, type ParsedQuery, parseQuery, tokenize } from "./query";
import type { SavedSearch } from "./saved";
import type { SearchIndex, SearchItem } from "./searchIndex";

/** The facets the panel counts, in the order it lists them. */
export type FacetKey = "type" | "platform" | "status" | "technique";

export const FACETS: readonly { readonly key: FacetKey; readonly label: string; readonly token: string }[] = [
  { key: "type", label: "Type", token: "type" },
  { key: "platform", label: "Platform", token: "p" },
  { key: "status", label: "Status", token: "s" },
  { key: "technique", label: "Technique", token: "t" },
];

const TYPE_ORDER = ["rule", "objective", "threat", "signal"];
const typeRank = (type: string): number => {
  const rank = TYPE_ORDER.indexOf(type);
  return rank < 0 ? TYPE_ORDER.length : rank;
};
const TYPE_GROUPS: Readonly<Record<string, string>> = {
  rule: "Rules",
  objective: "Objectives",
  threat: "Threats",
  signal: "Signals",
};

export interface FacetValueNode {
  readonly kind: "facetValue";
  readonly key: FacetKey;
  readonly value: string;
  readonly count: number;
  /** The query already has this filter: choosing it again takes it out. */
  readonly active: boolean;
}

export interface ResultNode {
  readonly kind: "result";
  readonly item: SearchItem;
  /** Its techniques, then each platform and status. */
  readonly description: string;
  readonly problems?: ItemProblems;
}

export type PanelNode =
  | {
      readonly kind: "notice";
      readonly id: string;
      readonly label: string;
      readonly icon: string;
      readonly detail?: string;
    }
  | { readonly kind: "facets"; readonly children: readonly PanelNode[] }
  | {
      readonly kind: "facet";
      readonly key: FacetKey;
      readonly label: string;
      readonly children: readonly FacetValueNode[];
      /** Values left out of `children` (only the most frequent are listed). */
      readonly more: number;
    }
  | FacetValueNode
  | {
      readonly kind: "group";
      readonly type: string;
      readonly label: string;
      /** Every result of the type, also those beyond `children` (an action on the group takes them all). */
      readonly items: readonly SearchItem[];
      /** The first results, then a notice of how many more there are. */
      readonly children: readonly PanelNode[];
    }
  | ResultNode
  | { readonly kind: "savedSearches"; readonly children: readonly PanelNode[] }
  | { readonly kind: "saved"; readonly search: SavedSearch; readonly active: boolean };

export interface PanelInput {
  /** The query as typed. */
  readonly text: string;
  readonly index: SearchIndex;
  /** The search's outcome; undefined for an empty query. */
  readonly outcome?: SearchOutcome;
  readonly saved: readonly SavedSearch[];
  readonly problems?: (item: SearchItem) => ItemProblems | undefined;
  /** At most this many results per type are listed (default 500). */
  readonly limit?: number;
  /** At most this many values per facet are listed (default 30). */
  readonly facetLimit?: number;
}

/** `$(icon) text` (the quick pick's notices) as an icon and a label. */
function splitIcon(label: string): { icon: string; label: string } {
  const match = /^\$\(([^)]+)\)\s*(.*)$/.exec(label);
  return match ? { icon: match[1] ?? "info", label: match[2] ?? "" } : { icon: "info", label };
}

/** Whether the query has `key:value` as a filter that is not negated. */
export function hasFilter(query: ParsedQuery, key: FilterKey, value: string): boolean {
  const wanted = value.toLowerCase();
  return query.filters.some((filter) => filter.key === key && !filter.negated && filter.value === wanted);
}

/** A token as it must be typed: a value with spaces is quoted again (`tokenize` took the quotes off). */
function retype(token: string): string {
  if (!/\s/.test(token)) return token;
  const colon = token.indexOf(":");
  if (colon > 0 && /^-?[A-Za-z]+$/.test(token.slice(0, colon)))
    return `${token.slice(0, colon + 1)}"${token.slice(colon + 1)}"`;
  return `"${token}"`;
}

/** The token a facet value adds to the query (`p:sentinel`, `t:T1003`). */
export function facetToken(key: FacetKey, value: string): string {
  const token = FACETS.find((facet) => facet.key === key)?.token ?? key;
  return `${token}:${/\s/.test(value) ? `"${value}"` : value}`;
}

/**
 * The query with a facet value toggled: added at the end when the query does not filter on it, else every
 * token that does (in any spelling: `p:`, `platform:`) taken out. The rest of the query is kept.
 */
export function toggleFacet(text: string, key: FacetKey, value: string): string {
  const query = parseQuery(text);
  if (!hasFilter(query, key, value)) {
    const base = text.trimEnd();
    return `${base}${base ? " " : ""}${facetToken(key, value)}`;
  }
  const wanted = value.toLowerCase();
  return tokenize(text)
    .map(retype)
    .filter((token) => {
      const one = parseQuery(token);
      const only = one.filters.length === 1 ? one.filters[0] : undefined;
      return !(only && only.key === key && !only.negated && only.value === wanted);
    })
    .join(" ");
}

function sortedValues(counts: ReadonlyMap<string, number>): [string, number][] {
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The facets of the results, with each value's count and whether the query filters on it. */
export function facetNodes(
  query: ParsedQuery,
  outcome: SearchOutcome,
  limit = 30,
): Extract<PanelNode, { kind: "facet" }>[] {
  const counted = facets(outcome.results);
  const nodes: Extract<PanelNode, { kind: "facet" }>[] = [];
  for (const facet of FACETS) {
    const values = sortedValues(counted[facet.key]);
    if (facet.key === "type")
      values.sort((a, b) => typeRank(a[0]) - typeRank(b[0]) || a[0].localeCompare(b[0]));
    if (values.length === 0) continue;
    nodes.push({
      kind: "facet",
      key: facet.key,
      label: facet.label,
      children: values.slice(0, limit).map(([value, count]) => ({
        kind: "facetValue",
        key: facet.key,
        value,
        count,
        active: hasFilter(query, facet.key, value),
      })),
      more: Math.max(0, values.length - limit),
    });
  }
  return nodes;
}

/** The panel's top level: notices, the facets, the results by type, then the saved searches. */
export function panelNodes(input: PanelInput): PanelNode[] {
  const query = parseQuery(input.text);
  const nodes: PanelNode[] = [];
  const saved: PanelNode[] = input.saved.map((search) => ({
    kind: "saved",
    search,
    active: search.query === input.text.trim(),
  }));
  const savedSection: PanelNode[] = saved.length > 0 ? [{ kind: "savedSearches", children: saved }] : [];
  if (!input.text.trim()) return savedSection;

  // The quick pick's notices (not a filter, needs a newer opentide, loading, no match), without its hints.
  present(query, input.index, input.outcome, { limit: Number.MAX_SAFE_INTEGER }).forEach((row, i) => {
    if (row.kind !== "notice") return;
    nodes.push({
      kind: "notice",
      id: `notice:${i}`,
      ...splitIcon(row.label),
      ...(row.detail ? { detail: row.detail } : {}),
    });
  });
  const outcome = input.outcome;
  if (outcome && outcome.results.length > 0) {
    nodes.push({ kind: "facets", children: facetNodes(query, outcome, input.facetLimit) });
    const byType = new Map<string, SearchItem[]>();
    for (const { item } of outcome.results) {
      const list = byType.get(item.type);
      if (list) list.push(item);
      else byType.set(item.type, [item]);
    }
    const types = [...byType.keys()].sort((a, b) => typeRank(a) - typeRank(b) || a.localeCompare(b));
    const limit = input.limit ?? 500;
    for (const type of types) {
      const items = byType.get(type) ?? [];
      const children: PanelNode[] = items.slice(0, limit).map((item) => {
        const problems = input.problems?.(item);
        return { kind: "result", item, description: describeItem(item), ...(problems ? { problems } : {}) };
      });
      if (items.length > limit)
        children.push({
          kind: "notice",
          id: `more:${type}`,
          icon: "ellipsis",
          label: `${(items.length - limit).toLocaleString("en-US")} more`,
          detail: "Narrow the search to list them. An action on the group runs on all of them.",
        });
      nodes.push({ kind: "group", type, label: TYPE_GROUPS[type] ?? type, items, children });
    }
  }
  return [...nodes, ...savedSection];
}

/** A stable id for a node (tree item ids keep expansion and selection across refreshes). */
export function nodeId(node: PanelNode): string {
  switch (node.kind) {
    case "notice":
      return node.id;
    case "facets":
      return "facets";
    case "facet":
      return `facet:${node.key}`;
    case "facetValue":
      return `facet:${node.key}:${node.value}`;
    case "group":
      return `group:${node.type}`;
    case "result":
      return `result:${node.item.folder}\u0000${node.item.id}`;
    case "savedSearches":
      return "saved";
    case "saved":
      return `saved:${node.search.name}`;
  }
}

/** The results an action on these nodes runs on: a result itself, a group all of its own; once each. */
export function itemsOf(nodes: readonly PanelNode[]): SearchItem[] {
  const seen = new Set<string>();
  const items: SearchItem[] = [];
  const add = (item: SearchItem) => {
    const key = `${item.folder}\u0000${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };
  for (const node of nodes) {
    if (node.kind === "result") add(node.item);
    else if (node.kind === "group") node.items.forEach(add);
  }
  return items;
}

/** Validate: the files of the results, per folder, each once. */
export function validateTargets(items: readonly SearchItem[]): { folder: string; files: string[] }[] {
  const byFolder = new Map<string, Set<string>>();
  for (const item of items) {
    if (!item.filePath) continue;
    const files = byFolder.get(item.folder) ?? new Set<string>();
    files.add(item.filePath);
    byFolder.set(item.folder, files);
  }
  return [...byFolder].map(([folder, files]) => ({ folder, files: [...files] }));
}

export interface FolderTarget {
  readonly folder: string;
  readonly uuids: string[];
  /** Results that qualified but are in another folder (one graph or deploy plan shows one folder). */
  readonly otherFolders: number;
  /** Results that do not qualify (no UUID; for a deploy preview, not a rule). */
  readonly skipped: number;
}

function folderTarget(
  items: readonly SearchItem[],
  qualifies: (item: SearchItem) => boolean,
): FolderTarget | undefined {
  const byFolder = new Map<string, string[]>();
  let skipped = 0;
  for (const item of items) {
    if (item.source !== "catalog" || !item.uuid || !qualifies(item)) {
      skipped += 1;
      continue;
    }
    const uuids = byFolder.get(item.folder) ?? [];
    if (!uuids.includes(item.uuid)) uuids.push(item.uuid);
    byFolder.set(item.folder, uuids);
  }
  let best: [string, string[]] | undefined;
  let total = 0;
  for (const entry of byFolder) {
    total += entry[1].length;
    if (!best || entry[1].length > best[1].length) best = entry;
  }
  if (!best) return undefined;
  return { folder: best[0], uuids: best[1], otherFolders: total - best[1].length, skipped };
}

/** Show in graph: the objects and signals with a UUID, in the folder most of them are in. */
export function graphTarget(items: readonly SearchItem[]): FolderTarget | undefined {
  return folderTarget(items, () => true);
}

/** Preview deploy: the rules, in the folder most of them are in (a deploy plan is one folder's). */
export function deployTarget(items: readonly SearchItem[]): FolderTarget | undefined {
  return folderTarget(items, (item) => item.type === "rule");
}

/** What an action left out, for a message after it ran (`""` when it took everything). */
export function leftOut(target: FolderTarget, what: string): string {
  const parts: string[] = [];
  if (target.skipped > 0) parts.push(`${target.skipped} not ${what}`);
  if (target.otherFolders > 0) parts.push(`${target.otherFolders} in other folders`);
  return parts.length > 0 ? `Left out: ${parts.join(", ")}.` : "";
}

/** The view's description: the result count. */
export function resultSummary(outcome: SearchOutcome | undefined): string {
  if (!outcome) return "";
  const count = outcome.results.length;
  return `${count.toLocaleString("en-US")} ${count === 1 ? "result" : "results"}`;
}

/**
 * What an action runs on: from a context menu, the clicked node and the selection VS Code passes;
 * from the view title or the palette (no node), every result of the current query (`undefined`).
 */
export function actionNodes(arg: unknown, args: unknown): PanelNode[] | undefined {
  const isNode = (value: unknown): value is PanelNode =>
    typeof value === "object" && value !== null && typeof (value as { kind?: unknown }).kind === "string";
  if (Array.isArray(args) && args.length > 0 && args.every(isNode)) return args;
  if (isNode(arg)) return [arg];
  return undefined;
}

export interface ValidatePlan {
  /**
   * One validate each. With `validate --file`, one per file; without it, one per folder (a run then
   * validates the whole folder, so one per result would validate it again for every result).
   */
  readonly runs: readonly { readonly folder: string; readonly files: readonly string[] }[];
  /** The files the runs cover. */
  readonly files: number;
  /** Files left out because they have unsaved edits (opentide reads the saved file). */
  readonly skipped: readonly string[];
}

export function validatePlan(
  batches: readonly { readonly folder: string; readonly files: readonly string[] }[],
  options: { readonly perFile: boolean; readonly skip?: ReadonlySet<string> },
): ValidatePlan {
  const runs: { folder: string; files: string[] }[] = [];
  const skipped: string[] = [];
  let files = 0;
  for (const batch of batches) {
    const kept = batch.files.filter((file) => {
      if (!options.skip?.has(file)) return true;
      skipped.push(file);
      return false;
    });
    if (kept.length === 0) continue;
    files += kept.length;
    if (options.perFile) for (const file of kept) runs.push({ folder: batch.folder, files: [file] });
    else runs.push({ folder: batch.folder, files: kept });
  }
  return { runs, files, skipped };
}

/** A value read again on the first `get()` after `invalidate()` (the Problems counts). */
export class Stale<T> {
  private value: { readonly current: T } | undefined;
  constructor(private readonly read: () => T) {}
  get(): T {
    this.value ??= { current: this.read() };
    return this.value.current;
  }
  invalidate(): void {
    this.value = undefined;
  }
}
