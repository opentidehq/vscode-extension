import database from "@vscode/codicons/src/icons/database.svg";
import person from "@vscode/codicons/src/icons/person.svg";
import pulse from "@vscode/codicons/src/icons/pulse.svg";
import serverEnvironment from "@vscode/codicons/src/icons/server-environment.svg";
import symbolEvent from "@vscode/codicons/src/icons/symbol-event.svg";
import warning from "@vscode/codicons/src/icons/warning.svg";

import objective from "../../images/objects/objective-dark.svg";
import rule from "../../images/objects/rule-dark.svg";
import threat from "../../images/objects/threat-dark.svg";
// The icons of the graph's kinds, as SVG text: an object type's own drawing (images/objects/), a codicon for
// the rest. Cytoscape draws on a canvas and an export has no icon font, so both take images; the page's own
// text takes the same drawings, for one look.
import type { ObjectIcon } from "../../src/core/catalog/objectIcons";
import type { NodeKind } from "../../src/features/graph/model";
import { NODE_ICONS, themeVar } from "../../src/features/graph/words";
import { icon } from "./dom";

const CODICONS: Readonly<Record<string, string>> = {
  database,
  person,
  pulse,
  "server-environment": serverEnvironment,
  "symbol-event": symbolEvent,
  warning,
};

const DRAWINGS: Readonly<Record<string, string>> = {
  "objects/objective": objective,
  "objects/rule": rule,
  "objects/threat": threat,
};

/** The SVG of `visual` in one colour (a drawing's parts keep their opacity). */
function glyphSvg(visual: ObjectIcon, color: string): string {
  const drawing = visual.file ? DRAWINGS[visual.file] : undefined;
  if (drawing) return drawing.replace(/#[0-9A-F]{6}/g, color);
  return (CODICONS[visual.codicon] ?? "").replaceAll("currentColor", color);
}

/** The SVG of a kind's icon, filled with `color`. */
export function kindSvg(kind: NodeKind, color: string): string {
  return glyphSvg(NODE_ICONS[kind], color);
}

/** The same as a data: URI, for the canvas. */
export function kindUri(kind: NodeKind, color: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(kindSvg(kind, color))}`;
}

/** A kind's icon in its colour, in the page's text; hidden from screen readers as every icon is. */
export function kindIcon(kind: NodeKind): HTMLSpanElement {
  const visual = NODE_ICONS[kind];
  const element = icon(visual.codicon);
  element.style.color = `var(${themeVar(visual.themeColor)})`;
  if (visual.file) {
    element.className = "codicon drawing";
    const parsed = new DOMParser().parseFromString(kindSvg(kind, "currentColor"), "image/svg+xml");
    element.append(document.importNode(parsed.documentElement, true));
  }
  return element;
}
