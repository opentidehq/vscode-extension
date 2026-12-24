// Exports of the drawn graph: SVG (from the laid-out positions) and Mermaid (the flowchart syntax
// opentide's generated docs use, documentation/diagram/). vscode-free and DOM-free.

import { type BoardGroup, ROW } from "./board";
import { bounds, CARD, type Point } from "./layout";
import { edgeLabel, type GraphEdge, type GraphNode, type NodeKind } from "./model";

/** One shape per kind, so colour is never the only signal (SPEC §14): an SVG has no icon font. */
export const KIND_SHAPES: Readonly<Record<NodeKind, string>> = {
  threat: "diamond",
  objective: "ellipse",
  signal: "triangle",
  rule: "round-rectangle",
  technique: "rectangle",
  actor: "hexagon",
  logsource: "barrel",
  platform: "octagon",
  missing: "rectangle",
};

export interface ExportPalette {
  readonly background: string;
  readonly foreground: string;
  readonly muted: string;
  /** A node's card, and the line around it. */
  readonly card: string;
  readonly border: string;
  readonly edge: string;
  readonly error: string;
  readonly font: string;
  readonly kinds: Readonly<Record<NodeKind, string>>;
}

export interface ExportGraph {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly positions: ReadonlyMap<string, Point>;
  /** Nodes drawn with the error outline. */
  readonly errors: ReadonlySet<string>;
  /** A node's name as drawn, its lines apart. */
  readonly label: (node: GraphNode) => string;
  /** The overview's cards, each with the title as drawn: its rows have no outline, and no links between. */
  readonly groups?: readonly (Omit<BoardGroup, "titles"> & { readonly title: string })[];
}

const SIZE = 14;
/** Where a card's shape and its text start. */
const SHAPE_X = 18;
const TEXT_X = 32;
const LINE = 14;
const R = SIZE / 2;

export function escapeXml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] ?? c,
  );
}

const fmt = (value: number): string => String(Math.round(value * 10) / 10);

function polygon(cx: number, cy: number, sides: number, rotation: number): string {
  const points: string[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = rotation + (2 * Math.PI * i) / sides;
    points.push(`${fmt(cx + R * Math.cos(angle))},${fmt(cy + R * Math.sin(angle))}`);
  }
  return points.join(" ");
}

function shape(kind: NodeKind, cx: number, cy: number, attributes: string): string {
  switch (KIND_SHAPES[kind]) {
    case "ellipse":
      return `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${R}" ry="${R}" ${attributes}/>`;
    case "diamond":
      return `<polygon points="${polygon(cx, cy, 4, 0)}" ${attributes}/>`;
    case "triangle":
      return `<polygon points="${polygon(cx, cy, 3, -Math.PI / 2)}" ${attributes}/>`;
    case "hexagon":
      return `<polygon points="${polygon(cx, cy, 6, 0)}" ${attributes}/>`;
    case "octagon":
      return `<polygon points="${polygon(cx, cy, 8, Math.PI / 8)}" ${attributes}/>`;
    case "round-rectangle":
    case "barrel":
      return `<rect x="${fmt(cx - R)}" y="${fmt(cy - R)}" width="${SIZE}" height="${SIZE}" rx="5" ${attributes}/>`;
    default:
      return `<rect x="${fmt(cx - R)}" y="${fmt(cy - R)}" width="${SIZE}" height="${SIZE}" ${attributes}/>`;
  }
}

/** The point where the line from the centre of a card towards (`dx`, `dy`) leaves the card. */
function edgeOfCard(from: Point, dx: number, dy: number): Point {
  const across = dx === 0 ? Number.POSITIVE_INFINITY : CARD.width / 2 / Math.abs(dx);
  const down = dy === 0 ? Number.POSITIVE_INFINITY : CARD.height / 2 / Math.abs(dy);
  const scale = Math.min(across, down, 0.5);
  return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** A self-contained SVG of the graph as drawn, in the given (theme) colours. */
export function toSvg(graph: ExportGraph, palette: ExportPalette, title: string): string {
  const groups = graph.groups ?? [];
  const board = groups.length > 0;
  const box = bounds([
    ...graph.positions.values(),
    // The corners of the cards, less the padding `bounds` puts around a node.
    ...groups.flatMap(({ x, y, width, height }) =>
      [-1, 1].map((side) => ({
        x: x + side * (width / 2 - CARD.width / 2),
        y: y + side * (height / 2 - CARD.height / 2),
      })),
    ),
  ]);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(box.x)} ${fmt(box.y)} ${fmt(box.width)} ${fmt(box.height)}" width="${fmt(box.width)}" height="${fmt(box.height)}" font-family="${escapeXml(palette.font)}" font-size="12">`,
    `<title>${escapeXml(title)}</title>`,
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${escapeXml(palette.edge)}"/></marker></defs>`,
    `<rect x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" fill="${escapeXml(palette.background)}"/>`,
  ];
  const card = (at: Point, width: number, height: number, stroke: string, extra = ""): string =>
    `<rect x="${fmt(at.x - width / 2)}" y="${fmt(at.y - height / 2)}" width="${fmt(width)}" height="${fmt(height)}" rx="6" fill="${escapeXml(palette.card)}" stroke="${escapeXml(stroke)}"${extra}/>`;
  for (const group of groups)
    parts.push(
      card(group, group.width, group.height, palette.border),
      `<text x="${fmt(group.x - group.width / 2 + 14)}" y="${fmt(group.y - group.height / 2 + 24)}" font-size="15" font-weight="bold" fill="${escapeXml(palette.foreground)}">${escapeXml(group.title)}</text>`,
    );
  for (const edge of board ? [] : graph.edges) {
    const from = graph.positions.get(edge.source);
    const to = graph.positions.get(edge.target);
    if (!from || !to) continue;
    const start = edgeOfCard(from, to.x - from.x, to.y - from.y);
    const end = edgeOfCard(to, from.x - to.x, from.y - to.y);
    const dash = edge.missing ? ` stroke-dasharray="5 4"` : "";
    const stroke = edge.missing ? palette.error : palette.edge;
    parts.push(
      `<line x1="${fmt(start.x)}" y1="${fmt(start.y)}" x2="${fmt(end.x)}" y2="${fmt(end.y)}" stroke="${escapeXml(stroke)}" stroke-width="1.2"${dash} marker-end="url(#arrow)"><title>${escapeXml(edgeLabel(edge))}</title></line>`,
    );
  }
  for (const node of graph.nodes) {
    const at = graph.positions.get(node.id);
    if (!at) continue;
    const error = graph.errors.has(node.id);
    const missing = node.kind === "missing";
    const left = at.x - (board ? ROW.width : CARD.width) / 2;
    const outline = board
      ? ""
      : card(
          at,
          CARD.width,
          CARD.height,
          error || missing ? palette.error : palette.border,
          `${error ? ` stroke-width="2"` : ""}${missing ? ` stroke-dasharray="4 3"` : ""}`,
        );
    const attributes = missing
      ? `fill="none" stroke="${escapeXml(palette.error)}"`
      : `fill="${escapeXml(palette.kinds[node.kind])}"`;
    const lines = graph.label(node).split("\n");
    const text = lines
      .map((line, i) => {
        const y = at.y + (i - (lines.length - 1) / 2) * LINE + 4;
        return `<tspan x="${fmt(left + TEXT_X)}" y="${fmt(y)}">${escapeXml(line)}</tspan>`;
      })
      .join("");
    parts.push(
      `<g><title>${escapeXml(`${node.kind}: ${node.label}${node.uuid ? ` (${node.uuid})` : ""}`)}</title>${outline}${shape(node.kind, left + SHAPE_X, at.y, attributes)}<text fill="${escapeXml(palette.foreground)}">${text}</text></g>`,
    );
  }
  parts.push("</svg>");
  return `${parts.join("\n")}\n`;
}

// Mermaid, as opentide's documentation/diagram/sanitize.py and graph.py write it.

export function mermaidIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+|_+$/g, "") || "node";
}

export function mermaidLabel(value: string, limit = 24): string {
  const cleaned =
    value
      .replace(/[()[\]{}|]/g, "")
      .replaceAll('"', "'")
      .replaceAll("\n", " ")
      .trim() || "node";
  const words = cleaned.split(/\s+/);
  const lines: string[] = [];
  let current = words[0] ?? "";
  for (const word of words.slice(1)) {
    const candidate = `${current} ${word}`;
    if (candidate.length <= limit) current = candidate;
    else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines.join("<br>");
}

const MERMAID_SHAPES: Readonly<Record<NodeKind, (label: string) => string>> = {
  threat: (label) => `{{"${label}"}}`,
  objective: (label) => `(["${label}"])`,
  signal: (label) => `>"${label}"]`,
  rule: (label) => `["${label}"]`,
  technique: (label) => `[/"${label}"/]`,
  actor: (label) => `(("${label}"))`,
  logsource: (label) => `[("${label}")]`,
  platform: (label) => `[["${label}"]]`,
  missing: (label) => `["${label}"]:::missing`,
};

/** A Mermaid flowchart of the nodes and edges (left to right). Identifiers stay unique. */
export function toMermaid(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): string {
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const node of nodes) {
    const base = mermaidIdentifier(`${node.kind}_${node.uuid ?? node.id}`);
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}_${n}`;
    used.add(id);
    ids.set(node.id, id);
  }
  const lines = ["flowchart LR"];
  for (const node of nodes) {
    const label = node.kind === "missing" ? `missing ${node.label}` : node.label;
    lines.push(`${ids.get(node.id)}${MERMAID_SHAPES[node.kind](mermaidLabel(label))}`);
  }
  for (const edge of edges) {
    const source = ids.get(edge.source);
    const target = ids.get(edge.target);
    if (!source || !target) continue;
    const arrow = edge.missing ? "-.->" : "-->";
    lines.push(`${source} ${arrow}|${mermaidLabel(edgeLabel(edge), 18)}| ${target}`);
  }
  if (nodes.some((node) => node.kind === "missing")) lines.push("classDef missing stroke-dasharray: 5 5");
  return `${lines.join("\n")}\n`;
}
