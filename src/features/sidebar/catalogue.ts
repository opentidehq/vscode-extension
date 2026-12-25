// The Catalogue view (SPEC §9): rules, objectives and threats from `info catalog`, each opening down its chain
// (threat → objectives → signals → rules), other groupings, and names from `workspace/symbol` until (or instead
// of) the catalogue. vscode-free.

import { objectIcon } from "../../core/catalog/objectIcons";
import { type RelationIndex, relationIndexOf } from "../../core/catalog/relations";
import { isLoaded, type LoadedObject, loadedObjects } from "../../core/catalog/rows";
import type { CatalogState } from "../../core/catalog/store";
import type { CatalogDocument, CatalogObject, CatalogSymbol } from "../../core/catalog/types";
import { platformName } from "../../core/platformNames";
import { deploymentLine } from "./deploymentState";
import { branch, filterNodes, messageNode, type TreeNode, type ViewModel } from "./node";
import { objectTooltip } from "./relationsModel";

export type GroupBy = "chain" | "type" | "platform" | "status" | "technique" | "folder";

/** What the view shows until the user picks another grouping. */
export const DEFAULT_GROUP_BY: GroupBy = "type";

export const GROUP_BY_LABELS: Readonly<Record<GroupBy, string>> = {
  type: "Rules, objectives and threats",
  chain: "Threat chain",
  platform: "Platform",
  status: "Status",
  technique: "Technique",
  folder: "Folder",
};

/** The group of an object file at the workspace root, by folder. */
export const WORKSPACE_ROOT_GROUP = "Workspace root";

/** The directory of a workspace-relative path (forward slashes); "" at the root. */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export interface ProblemCount {
  readonly errors: number;
  readonly warnings: number;
}

export interface CatalogueFolder {
  readonly path: string;
  readonly name: string;
  readonly state: CatalogState;
}

export interface CatalogueInput {
  readonly folders: readonly CatalogueFolder[];
  readonly groupBy: GroupBy;
  readonly filter?: string;
  /** Problems of an absolute file path (the Problems panel's counts), asked for when a row is drawn or hovered. */
  readonly problems?: (file: string) => ProblemCount | undefined;
}

/** A folder's input with its relation index, for the tooltips. */
interface ScopedInput extends CatalogueInput {
  readonly index: () => RelationIndex;
}

/** The view's message over a catalogue from the language server's index (an editor-only runtime). */
export const SERVER_CATALOGUE_MESSAGE =
  "From the language server's index: names, files and references. Platforms, techniques and deployment need opentide.";

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `✗ 2 ! 1`: problem counts as text, so colour is never the only signal. */
export function problemBadge(count: ProblemCount | undefined): string {
  if (!count) return "";
  const parts: string[] = [];
  if (count.errors > 0) parts.push(`✗ ${count.errors}`);
  if (count.warnings > 0) parts.push(`! ${count.warnings}`);
  return parts.join(" ");
}

/** `Sentinel · Splunk (inert)`: a rule's platform blocks, inert ones marked. */
export function platformsText(object: CatalogObject): string {
  return object.platforms
    .map((p) => {
      const inert = p.strategy?.toUpperCase() === "INERT" || p.status?.toUpperCase() === "INERT";
      return `${platformName(p.id).short}${inert ? " (inert)" : ""}`;
    })
    .join(" · ");
}

function techniquesOf(object: CatalogObject): string[] {
  return [...new Set([...object.techniques.own, ...object.techniques.inherited])];
}

function searchText(object: CatalogObject): string {
  return [object.name, object.uuid ?? "", object.path, ...techniquesOf(object)].join("\n").toLowerCase();
}

/** The model of the Catalogue view. */
export function buildCatalogue(input: CatalogueInput): ViewModel {
  const multi = input.folders.length > 1;
  const nodes: TreeNode[] = [];
  const messages: string[] = [];
  let loadErrors = 0;
  for (const folder of input.folders) {
    const built = buildFolder(folder, input, multi);
    loadErrors += built.loadErrors;
    if (built.message) messages.push(multi ? `${folder.name}: ${built.message}` : built.message);
    if (multi) {
      nodes.push(
        branch(
          {
            id: `folder:${folder.path}`,
            label: folder.name,
            icon: "root-folder",
            tooltip: folder.path,
            search: folder.name.toLowerCase(),
          },
          built.nodes,
          "expanded",
        ),
      );
    } else nodes.push(...built.nodes);
  }
  const filtered = filterNodes(nodes, input.filter);
  const description = [
    input.groupBy === DEFAULT_GROUP_BY ? "" : `by ${GROUP_BY_LABELS[input.groupBy].toLowerCase()}`,
    input.filter?.trim() ? `“${input.filter.trim()}”` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    nodes: filtered,
    ...(messages.length > 0 ? { message: messages.join(" ") } : {}),
    ...(description ? { description } : {}),
    ...(loadErrors > 0
      ? { badge: { value: loadErrors, tooltip: `${plural(loadErrors, "file")} failed to load` } }
      : {}),
  };
}

interface Built {
  nodes: TreeNode[];
  message?: string;
  loadErrors: number;
}

function buildFolder(folder: CatalogueFolder, input: CatalogueInput, multi: boolean): Built {
  const state = folder.state;
  const prefix = multi ? `${folder.path}|` : "";
  if (state.catalog) {
    const { catalog } = state;
    const scoped: ScopedInput = { ...input, index: () => relationIndexOf(catalog) };
    const nodes = fromCatalog(catalog, folder.path, scoped, prefix);
    const loadErrors = state.catalog.objects.filter((o) => o.load_error).length;
    if (state.source === "server")
      return {
        nodes,
        loadErrors,
        message: SERVER_CATALOGUE_MESSAGE,
      };
    if (state.status === "error")
      return { nodes, loadErrors, message: `The last refresh failed (${state.error ?? "unknown error"}).` };
    return { nodes, loadErrors };
  }
  if (state.symbols && state.symbols.length > 0) {
    const reason =
      state.unavailable?.message ?? (state.error ? `The catalogue failed: ${state.error}` : undefined);
    const needs = state.unavailable?.reason === "needs-command";
    return {
      nodes: [
        ...(needs
          ? [
              messageNode(`${prefix}names-only`, "Names only", "info", {
                description: "Switch Runtime… for relations and coverage",
                tooltip: state.unavailable?.message,
                command: { command: "opentide.switchRuntime", title: "Switch Runtime…" },
              }),
            ]
          : []),
        ...fromSymbols(state.symbols, prefix),
      ],
      loadErrors: 0,
      message: needs
        ? "This opentide has no `info catalog`: names from the language server."
        : `${reason ? `${reason} ` : ""}Showing names from the language server.`,
    };
  }
  if (state.status === "empty" || state.status === "loading")
    return {
      nodes: [messageNode(`${prefix}loading`, "Loading the catalogue…", "loading~spin")],
      loadErrors: 0,
    };
  if (state.status === "error")
    return {
      nodes: [
        messageNode(`${prefix}error`, "The catalogue did not load", "error", {
          description: state.error,
          tooltip: state.error,
          command: { command: "opentide.sidebar.refresh", title: "Retry" },
          ref: { kind: "retry", view: "catalogue" },
        }),
      ],
      loadErrors: 0,
    };
  if (state.unavailable?.reason === "needs-command")
    return {
      nodes: [
        messageNode(`${prefix}needs`, "Needs a newer opentide", "info", {
          description: `with \`${state.unavailable.command ?? "info catalog"}\``,
          tooltip: state.unavailable.message,
          command: { command: "opentide.switchRuntime", title: "Switch Runtime…" },
        }),
      ],
      loadErrors: 0,
    };
  // untrusted, no-runtime, editor-only, or an empty repository: the welcome view explains (multi-root:
  // a line per folder).
  if (multi && state.unavailable)
    return { nodes: [messageNode(`${prefix}unavailable`, state.unavailable.message, "info")], loadErrors: 0 };
  return { nodes: [], loadErrors: 0 };
}

/** The tooltip's deployment line of a rule; empty when it has no platform and no deployment. */
function deploymentText(object: LoadedObject): string {
  const line = deploymentLine(object);
  return line ? `Deployed: ${line}` : "";
}

function objectNode(
  object: LoadedObject,
  folder: string,
  input: ScopedInput,
  id: string,
  extra: { description?: string; children?: TreeNode[] } = {},
): TreeNode {
  const problems = (): ProblemCount | undefined => input.problems?.(object.file_path);
  // What sets this row apart, and nothing a row beside it says too: techniques and paths are in the tooltip.
  const description = object.type === "rule" ? platformsText(object) : (extra.description ?? "");
  const tooltip = (): string => {
    const count = problems();
    return objectTooltip(object, input.index(), [
      `UUID ${object.uuid}`,
      object.type === "rule" ? deploymentText(object) : "",
      techniquesOf(object).length ? `Techniques: ${techniquesOf(object).join(", ")}` : "",
      count && (count.errors || count.warnings)
        ? `${plural(count.errors, "error")}, ${plural(count.warnings, "warning")}`
        : "",
    ]);
  };
  const icon = objectIcon(object.type);
  const node: Omit<TreeNode, "children" | "collapsed"> = {
    id,
    label: object.name || object.path,
    ...(description ? { description } : {}),
    tooltipMarkdown: tooltip,
    icon: icon.codicon,
    iconColor: icon.themeColor,
    ...(icon.file ? { iconFile: icon.file } : {}),
    contextValue: `object.${object.type}`,
    open: { path: object.file_path, line: Math.max(0, object.line - 1) },
    // VS Code marks the row as it marks the file in the Explorer: the label in the colour of its worst
    // problem, their number at the right edge (seen however narrow the sidebar is), and Git's state.
    spoken: () => problemBadge(problems()) || undefined,
    ref: {
      kind: "object",
      folder,
      uuid: object.uuid,
      type: object.type,
      name: object.name,
      file: object.file_path,
    },
    search: () => searchText(object),
  };
  return extra.children ? branch(node, extra.children) : node;
}

function group(
  id: string,
  label: string,
  icon: string,
  children: TreeNode[],
  tooltip?: string,
  iconFile?: string,
  collapsed: "collapsed" | "expanded" = "collapsed",
): TreeNode {
  return branch(
    {
      id,
      label,
      icon,
      ...(iconFile ? { iconFile } : {}),
      group: true,
      description: String(children.length),
      ...(tooltip ? { tooltip } : {}),
      search: label.toLowerCase(),
    },
    children,
    collapsed,
  );
}

function loadErrorNode(object: CatalogObject, prefix: string): TreeNode {
  const error = object.load_error;
  const where = object.path ?? object.file_path ?? object.name;
  return {
    id: `${prefix}load:${where}`,
    label: where,
    description: error?.code,
    tooltip: `${error?.message ?? "Did not load"}${error?.line ? ` (line ${error.line})` : ""}`,
    icon: "error",
    iconColor: "problemsErrorIcon.foreground",
    contextValue: "loadError",
    ...(object.file_path
      ? { open: { path: object.file_path, line: Math.max(0, (error?.line ?? 1) - 1) } }
      : {}),
    search: `${where}\n${object.name ?? ""}`.toLowerCase(),
  };
}

function byName(a: CatalogObject, b: CatalogObject): number {
  return (a.name || a.path || "").localeCompare(b.name || b.path || "");
}

function fromCatalog(doc: CatalogDocument, folder: string, input: ScopedInput, prefix: string): TreeNode[] {
  const loaded = loadedObjects(doc.objects);
  // First in the view and open: a file that does not load is in no other group, and nothing else about it works.
  const failed = doc.objects.filter((o) => !isLoaded(o));
  const failedGroup = failed.length
    ? [
        group(
          `${prefix}group:failed`,
          "Files that failed to load",
          "error",
          failed.map((o) => loadErrorNode(o, prefix)),
          "opentide cannot read these files, so they are in no other list, in no graph and in no deploy",
          undefined,
          "expanded",
        ),
      ]
    : [];
  const rules = loaded.filter((o) => o.type === "rule").sort(byName);
  const ruleNode = (rule: LoadedObject, parentId: string) =>
    objectNode(rule, folder, input, `${parentId}/${rule.uuid}`);
  if (input.groupBy === "chain") {
    const chains = chainOf(doc, loaded, folder, input);
    return [...failedGroup, ...byChain(chains, loaded, folder, input, prefix)];
  }
  if (input.groupBy === "type")
    return [...failedGroup, ...byType(chainOf(doc, loaded, folder, input), loaded, prefix, ruleNode)];
  if (input.groupBy === "folder") return [...failedGroup, ...byFolder(loaded, folder, input, prefix)];
  const buckets = new Map<string, LoadedObject[]>();
  const none: LoadedObject[] = [];
  for (const rule of rules) {
    const keys =
      input.groupBy === "platform"
        ? rule.platforms.map((p) => p.id)
        : input.groupBy === "status"
          ? rule.platforms.map((p) => p.status || "")
          : techniquesOf(rule);
    const distinct = [...new Set(keys.filter(Boolean))];
    if (distinct.length === 0) none.push(rule);
    for (const key of distinct) buckets.set(key, [...(buckets.get(key) ?? []), rule]);
  }
  const label = (key: string): string => {
    if (input.groupBy === "platform") return platformName(key).long;
    if (input.groupBy === "technique") {
      const name = doc.attack?.techniques?.[key]?.name;
      return name ? `${key} ${name}` : key;
    }
    return key;
  };
  const icon =
    input.groupBy === "platform"
      ? "server"
      : input.groupBy === "status"
        ? "tag"
        : objectIcon("technique").codicon;
  const noneLabel =
    input.groupBy === "platform" ? "No platform" : input.groupBy === "status" ? "No status" : "No technique";
  return [
    ...failedGroup,
    ...[...buckets.keys()].sort().map((key) => {
      const id = `${prefix}${input.groupBy}:${key}`;
      return group(
        id,
        label(key),
        icon,
        (buckets.get(key) ?? []).map((rule) => ruleNode(rule, id)),
      );
    }),
    ...(none.length
      ? [
          group(
            `${prefix}${input.groupBy}:none`,
            noneLabel,
            "circle-slash",
            none.map((r) => ruleNode(r, `${prefix}${input.groupBy}:none`)),
          ),
        ]
      : []),
  ];
}

/**
 * Rules, objectives and threats, in that order: what people work on first. Rules are open unless there are too
 * many to look through; an objective or a threat opens down its chain.
 */
function byType(
  chains: Chains,
  loaded: readonly LoadedObject[],
  prefix: string,
  ruleNode: (rule: LoadedObject, parentId: string) => TreeNode,
): TreeNode[] {
  const nodeOf: Readonly<Record<string, (object: LoadedObject, parentId: string) => TreeNode>> = {
    rule: ruleNode,
    objective: chains.objectiveNode,
    threat: chains.threatNode,
  };
  return FAMILIES.map(([type, label, icon]) => {
    const id = `${prefix}type:${type}`;
    const objects = loaded.filter((o) => o.type === type).sort(byName);
    return group(
      id,
      label,
      icon,
      objects.map((o) => (nodeOf[type] ?? ruleNode)(o, id)),
      undefined,
      objectIcon(type).file,
      type === "rule" && objects.length <= OPEN_RULES ? "expanded" : "collapsed",
    );
  });
}

/** Up to this many rules, their group starts open. */
const OPEN_RULES = 100;

/**
 * Every object (threats, objectives and rules) under the directory its file is in, relative to the
 * workspace: one group per directory, so the object folders `paths.toml` names stay apart.
 */
function byFolder(
  loaded: readonly LoadedObject[],
  folder: string,
  input: ScopedInput,
  prefix: string,
): TreeNode[] {
  const order = new Map(FAMILIES.map(([type], i) => [type, i]));
  const rank = (o: LoadedObject): number => order.get(o.type) ?? FAMILIES.length;
  const buckets = new Map<string, LoadedObject[]>();
  for (const object of loaded) {
    const dir = folderOf(object.path);
    buckets.set(dir, [...(buckets.get(dir) ?? []), object]);
  }
  return [...buckets.keys()]
    .sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map((dir) => {
      const id = `${prefix}folder:${dir}`;
      const objects = [...(buckets.get(dir) ?? [])].sort((a, b) => rank(a) - rank(b) || byName(a, b));
      return group(
        id,
        dir || WORKSPACE_ROOT_GROUP,
        "folder",
        objects.map((o) => objectNode(o, folder, input, `${id}/${o.uuid}`)),
        dir ? `${dir}/` : "Files at the workspace's root",
      );
    });
}

/** How the objects chain, and the nodes that open down the chain. */
interface Chains {
  /** The objectives and threats of the folder, by name. */
  readonly objectives: readonly LoadedObject[];
  readonly threats: readonly LoadedObject[];
  /** Whether the objective covers a threat that exists. */
  covers(objective: LoadedObject): boolean;
  /** The rules an objective or one of its signals holds. */
  readonly placed: ReadonlySet<string>;
  objectiveNode(objective: LoadedObject, parentId: string): TreeNode;
  threatNode(threat: LoadedObject, parentId: string): TreeNode;
}

function chainOf(
  doc: CatalogDocument,
  loaded: readonly LoadedObject[],
  folder: string,
  input: ScopedInput,
): Chains {
  const byUuid = new Map(loaded.map((o) => [o.uuid, o]));
  const signals = new Map(doc.signals.map((s) => [s.uuid, s]));
  // rule → its objective (directly or through a signal); objective → signal → rules.
  const direct = new Map<string, LoadedObject[]>();
  const viaSignal = new Map<string, LoadedObject[]>();
  const placed = new Set<string>();
  const covers = new Map<string, string[]>();
  for (const edge of doc.edges) {
    if (edge.missing) continue;
    if (edge.kind === "implements") {
      const rule = byUuid.get(edge.from);
      if (rule?.type !== "rule") continue;
      const target = byUuid.get(edge.to);
      if (target?.type === "objective") {
        direct.set(target.uuid, [...(direct.get(target.uuid) ?? []), rule]);
        placed.add(rule.uuid);
      } else if (signals.has(edge.to)) {
        viaSignal.set(edge.to, [...(viaSignal.get(edge.to) ?? []), rule]);
        if (byUuid.get(signals.get(edge.to)?.objective ?? "")?.type === "objective") placed.add(rule.uuid);
      }
    } else if (edge.kind === "covers") {
      if (byUuid.get(edge.to)?.type === "threat")
        covers.set(edge.from, [...(covers.get(edge.from) ?? []), edge.to]);
    }
  }
  const signalsOf = (objective: string) => doc.signals.filter((s) => s.objective === objective);
  const rulesOf = (objective: string): number =>
    new Set([
      ...(direct.get(objective) ?? []).map((r) => r.uuid),
      ...signalsOf(objective).flatMap((s) => (viaSignal.get(s.uuid) ?? []).map((r) => r.uuid)),
    ]).size;
  const objectiveNode = (objective: LoadedObject, parentId: string): TreeNode => {
    const id = `${parentId}/${objective.uuid}`;
    const children: TreeNode[] = [
      ...signalsOf(objective.uuid).map((signal) => {
        const signalId = `${id}/${signal.uuid}`;
        const rules = [...(viaSignal.get(signal.uuid) ?? [])].sort(byName);
        return branch(
          {
            id: signalId,
            label: signal.name,
            description: some(rules.length, "rule"),
            icon: objectIcon("signal").codicon,
            iconColor: objectIcon("signal").themeColor,
            contextValue: "signal",
            tooltip: `Signal of ${objective.name}: ${signal.uuid}`,
            ref: { kind: "signal", folder, uuid: signal.uuid, name: signal.name, objective: objective.uuid },
            search: `${signal.name}\n${signal.uuid}`.toLowerCase(),
          },
          rules.map((rule) => objectNode(rule, folder, input, `${signalId}/${rule.uuid}`)),
        );
      }),
      ...[...(direct.get(objective.uuid) ?? [])]
        .sort(byName)
        .map((rule) => objectNode(rule, folder, input, `${id}/${rule.uuid}`)),
    ];
    return objectNode(objective, folder, input, id, {
      description: some(rulesOf(objective.uuid), "rule"),
      children,
    });
  };
  const objectives = loaded.filter((o) => o.type === "objective").sort(byName);
  const threats = loaded.filter((o) => o.type === "threat").sort(byName);
  const byThreat = new Map<string, LoadedObject[]>();
  for (const objective of objectives)
    for (const threat of covers.get(objective.uuid) ?? [])
      byThreat.set(threat, [...(byThreat.get(threat) ?? []), objective]);
  const threatNode = (threat: LoadedObject, parentId: string): TreeNode => {
    const id = `${parentId}/${threat.uuid}`;
    const mine = byThreat.get(threat.uuid) ?? [];
    const rules = mine.reduce((sum, o) => sum + rulesOf(o.uuid), 0);
    return objectNode(threat, folder, input, id, {
      description: [some(mine.length, "objective"), some(rules, "rule")].filter(Boolean).join(" · "),
      children: mine.map((o) => objectiveNode(o, id)),
    });
  };
  return {
    objectives,
    threats,
    covers: (objective) => (covers.get(objective.uuid)?.length ?? 0) > 0,
    placed,
    objectiveNode,
    threatNode,
  };
}

/** `2 rules`; nothing for none, so that the rows that have some stand out. */
const some = (n: number, word: string): string => (n > 0 ? plural(n, word) : "");

function byChain(
  chains: Chains,
  loaded: readonly LoadedObject[],
  folder: string,
  input: ScopedInput,
  prefix: string,
): TreeNode[] {
  const nodes = chains.threats.map((threat) => chains.threatNode(threat, `${prefix}chain:`));
  const orphanObjectives = chains.objectives.filter((o) => !chains.covers(o));
  if (orphanObjectives.length) {
    const id = `${prefix}group:no-threat`;
    nodes.push(
      group(
        id,
        "Objectives without a threat",
        "target",
        orphanObjectives.map((o) => chains.objectiveNode(o, id)),
      ),
    );
  }
  const orphanRules = loaded.filter((o) => o.type === "rule" && !chains.placed.has(o.uuid)).sort(byName);
  if (orphanRules.length) {
    const id = `${prefix}group:no-objective`;
    nodes.push(
      group(
        id,
        "Rules without an objective",
        objectIcon("rule").codicon,
        orphanRules.map((r) => objectNode(r, folder, input, `${id}/${r.uuid}`)),
        "Rules whose detection_model names no objective or signal that exists",
      ),
    );
  }
  return nodes;
}

const FAMILIES: readonly [string, string, string][] = [
  ["rule", "Rules", objectIcon("rule").codicon],
  ["objective", "Objectives", objectIcon("objective").codicon],
  ["threat", "Threats", objectIcon("threat").codicon],
];

/** Names and locations from `workspace/symbol`, by family. */
export function fromSymbols(symbols: readonly CatalogSymbol[], prefix = ""): TreeNode[] {
  const known = new Set(FAMILIES.map(([family]) => family));
  const families: [string, string, string][] = [...FAMILIES];
  if (symbols.some((s) => !known.has(s.family))) families.push(["", "Other", "symbol-misc"]);
  return families
    .map(([family, label, icon]) => {
      const id = `${prefix}symbols:${family}`;
      const items = symbols
        .filter((s) => (family ? s.family === family : !known.has(s.family)))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s): TreeNode => ({
          id: `${id}/${s.uri}#${s.line}`,
          label: s.name,
          icon: objectIcon(s.family).codicon,
          iconColor: objectIcon(s.family).themeColor,
          ...(objectIcon(s.family).file ? { iconFile: objectIcon(s.family).file } : {}),
          contextValue: `symbol.${s.family || "other"}`,
          open: { uri: s.uri, line: s.line, character: s.character },
          tooltip: decodeURIComponent(s.uri.replace(/^file:\/\//, "")),
          search: s.name.toLowerCase(),
        }));
      return group(id, label, icon, items, undefined, objectIcon(family).file);
    })
    .filter((node) => (node.children?.length ?? 0) > 0);
}

/** Is a folder's catalogue loaded and empty (no object at all)? */
export function isEmptyRepository(state: CatalogState): boolean {
  return state.status === "ready" && (state.catalog?.objects.length ?? 0) === 0;
}
