// The graph's overview: every object on a board of cards, one per ATT&CK tactic in the order an attack
// runs, each object once, under the first tactic it serves. A graph of a few hundred objects laid out by
// its links is a hairball no one can read; a board says at a glance where the catalogue is thick and where
// it is thin, and the links of an object still show when it is pointed at. vscode-free and DOM-free.
import { NODE_BOX, type Point } from "./layout";
import type { GraphEdge, GraphNode, NodeKind } from "./model";

/** One card: a tactic and the box its objects are in. */
export interface BoardGroup {
  readonly id: string;
  /** The card's title, the longest first: the first that fits its width is drawn. */
  readonly titles: readonly string[];
  /** The centre and the size of the card. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Board {
  readonly positions: Map<string, Point>;
  readonly groups: readonly BoardGroup[];
}

/** An object's row on a card. */
export const ROW = { width: NODE_BOX.width, height: 24 } as const;
/** Around a card's rows, and above them for its title. */
const PAD = 12;
export const TITLE = 40;
const GAP = 24;

/** What a card lists first: what detects, then what it detects. */
const KIND_ORDER: readonly NodeKind[] = ["rule", "signal", "objective", "threat"];
const rankOf = (kind: NodeKind): number => {
  const at = KIND_ORDER.indexOf(kind);
  return at < 0 ? KIND_ORDER.length : at;
};

/** Where an object that serves no tactic goes, after the tactics. */
const OTHER: Readonly<Partial<Record<NodeKind, string>>> = {
  actor: "Actors",
  logsource: "Log sources",
  platform: "Platforms",
  missing: "Missing references",
};
const LAST = Number.MAX_SAFE_INTEGER;

interface Card {
  readonly name: string;
  readonly order: number;
  readonly nodes: GraphNode[];
}

function cards(nodes: readonly GraphNode[]): Card[] {
  const byName = new Map<string, Card>();
  for (const node of nodes) {
    const { name, order } = node.tactic ?? { name: OTHER[node.kind] ?? "No ATT&CK tactic", order: LAST };
    const card = byName.get(name);
    if (card) card.nodes.push(node);
    else byName.set(name, { name, order, nodes: [node] });
  }
  const all = [...byName.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  for (const card of all)
    card.nodes.sort((a, b) => rankOf(a.kind) - rankOf(b.kind) || a.label.localeCompare(b.label));
  return all;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** What a card holds, and how much of it is detected. */
function titlesOf(card: Card, gaps: ReadonlySet<string>): string[] {
  const rules = card.nodes.filter((node) => node.kind === "rule").length;
  const threats = card.nodes.filter((node) => node.kind === "threat");
  const covered = threats.filter((node) => !gaps.has(node.id)).length;
  const facts = [
    ...(rules > 0 ? [plural(rules, "rule")] : []),
    ...(threats.length > 0 ? [`${covered} of ${plural(threats.length, "threat")} covered by a rule`] : []),
  ];
  const short = `${card.name}  ${card.nodes.length}`;
  return facts.length > 0
    ? [`${card.name}  ·  ${facts.join("  ·  ")}`, short, card.name]
    : [short, card.name];
}

const columnsOf = (card: Card, rows: number): number => Math.ceil(card.nodes.length / rows);
const widthOf = (columns: number): number => columns * ROW.width + 2 * PAD;
const heightOf = (rows: number): number => TITLE + rows * ROW.height + PAD;

/** Cards side by side: the columns they have between them, and the rows of the tallest. */
interface Shelf {
  readonly from: number;
  readonly to: number;
  readonly rows: number;
}

/** The fewest rows that fit the cards `from`..`to` side by side in `width`, if any number does. */
function rowsFor(all: readonly Card[], from: number, to: number, width: number): number | undefined {
  const shelf = all.slice(from, to);
  const wide = (rows: number): number =>
    shelf.reduce((sum, card) => sum + widthOf(columnsOf(card, rows)) + GAP, -GAP);
  let high = Math.max(...shelf.map((card) => card.nodes.length));
  if (wide(high) > width) return undefined;
  let low = 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (wide(middle) <= width) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** The cards, in order, on shelves of `width` that are together as low as they can be. */
function shelve(all: readonly Card[], width: number): { shelves: Shelf[]; height: number } {
  // best[i]: the lowest way to place the first i cards, and the last shelf of it.
  const best: { height: number; shelf: Shelf | undefined }[] = [{ height: -GAP, shelf: undefined }];
  for (let to = 1; to <= all.length; to += 1) {
    let lowest = { height: Number.POSITIVE_INFINITY, shelf: undefined as Shelf | undefined };
    for (let from = to - 1; from >= 0; from -= 1) {
      const rows = rowsFor(all, from, to, width);
      if (rows === undefined) break;
      const height = (best[from]?.height ?? 0) + GAP + heightOf(rows);
      if (height < lowest.height) lowest = { height, shelf: { from, to, rows } };
    }
    best.push(lowest);
  }
  const shelves: Shelf[] = [];
  for (let shelf = best[all.length]?.shelf; shelf; shelf = best[shelf.from]?.shelf) shelves.unshift(shelf);
  return { shelves, height: best[all.length]?.height ?? 0 };
}

/**
 * The board for a canvas `aspect` times as wide as it is tall: the width that leaves its text the largest
 * when the whole board is in view.
 */
export function boardLayout(
  nodes: readonly GraphNode[],
  aspect = 1.5,
  gaps: ReadonlySet<string> = new Set(),
): Board {
  const all = cards(nodes);
  const positions = new Map<string, Point>();
  if (all.length === 0) return { positions, groups: [] };
  const shape = Number.isFinite(aspect) && aspect > 0 ? Math.min(4, Math.max(0.4, aspect)) : 1.5;
  // Widths of whole columns, up to all the cards on one shelf as wide as the canvas is.
  const widest = Math.min(48, Math.ceil(nodes.length / 3) + all.length);
  let best: { shelves: Shelf[]; scale: number } = { shelves: [], scale: 0 };
  for (let columns = 1; columns <= widest; columns += 1) {
    const width = widthOf(columns);
    const { shelves, height } = shelve(all, width);
    const scale = Math.min(shape / width, 1 / height);
    if (scale > best.scale * 1.0001) best = { shelves, scale };
  }
  const groups: BoardGroup[] = [];
  let top = 0;
  for (const { from, to, rows } of best.shelves) {
    let left = 0;
    for (const card of all.slice(from, to)) {
      const width = widthOf(columnsOf(card, rows));
      const height = heightOf(Math.min(rows, card.nodes.length));
      groups.push({
        id: `group:${card.name}`,
        titles: titlesOf(card, gaps),
        x: left + width / 2,
        y: top + height / 2,
        width,
        height,
      });
      card.nodes.forEach((node, i) => {
        positions.set(node.id, {
          x: left + PAD + (Math.floor(i / rows) + 0.5) * ROW.width,
          y: top + TITLE + ((i % rows) + 0.5) * ROW.height,
        });
      });
      left += width + GAP;
    }
    top += heightOf(rows) + GAP;
  }
  return { positions, groups };
}

/** The threats no rule detects: no rule implements an objective, or a signal of one, that covers them. */
export function undetected(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Set<string> {
  const kinds = new Map(nodes.map((node) => [node.id, node.kind]));
  const signalOf = new Map<string, string>();
  const covers = new Map<string, string[]>();
  const detected = new Set<string>();
  for (const edge of edges) {
    if (edge.kind === "signal") signalOf.set(edge.target, edge.source);
    if (edge.kind === "covers") covers.set(edge.source, [...(covers.get(edge.source) ?? []), edge.target]);
  }
  for (const edge of edges) {
    if (kinds.get(edge.source) !== "rule") continue;
    if (kinds.get(edge.target) === "threat") detected.add(edge.target);
    const objective = signalOf.get(edge.target) ?? edge.target;
    for (const threat of covers.get(objective) ?? []) detected.add(threat);
  }
  return new Set(nodes.filter((n) => n.kind === "threat" && !detected.has(n.id)).map((n) => n.id));
}
