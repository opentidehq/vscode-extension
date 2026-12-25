import database from "@vscode/codicons/src/icons/database.svg";
import person from "@vscode/codicons/src/icons/person.svg";
import pulse from "@vscode/codicons/src/icons/pulse.svg";
import serverEnvironment from "@vscode/codicons/src/icons/server-environment.svg";
import symbolEvent from "@vscode/codicons/src/icons/symbol-event.svg";
import warning from "@vscode/codicons/src/icons/warning.svg";

// The icons of the graph's kinds, as SVG text: an object type's own drawing (shared/drawings.ts), a codicon for
// the rest. Cytoscape draws on a canvas and an export has no icon font, so both take images; the page's own
// text takes the same drawings, for one look.
import type { NodeKind } from "../../src/features/graph/model";
import { NODE_ICONS, themeVar } from "../../src/features/graph/words";
import { drawingIcon, drawingSvg } from "../shared/drawings";
import { icon } from "./dom";

const CODICONS: Readonly<Record<string, string>> = {
  database,
  person,
  pulse,
  "server-environment": serverEnvironment,
  "symbol-event": symbolEvent,
  warning,
};

/** The SVG of a kind's icon in one colour. */
export function kindSvg(kind: NodeKind, color: string): string {
  return (
    drawingSvg(kind, color) ?? (CODICONS[NODE_ICONS[kind].codicon] ?? "").replaceAll("currentColor", color)
  );
}

/** The same as a data: URI, for the canvas. */
export function kindUri(kind: NodeKind, color: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(kindSvg(kind, color))}`;
}

/** A kind's icon in its colour, in the page's text; hidden from screen readers as every icon is. */
export function kindIcon(kind: NodeKind): HTMLSpanElement {
  if (kind === "threat" || kind === "objective" || kind === "rule") return drawingIcon(kind);
  const element = icon(NODE_ICONS[kind].codicon);
  element.style.color = `var(${themeVar(NODE_ICONS[kind].themeColor)})`;
  return element;
}
