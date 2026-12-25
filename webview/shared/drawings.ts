import objective from "../../images/objects/objective-dark.svg";
import rule from "../../images/objects/rule-dark.svg";
import threat from "../../images/objects/threat-dark.svg";
// The object types' own drawings (images/objects/) in a page: a page's codicon font has no glyph for them.
import { type IconKind, OBJECT_ICONS, themeColorVariable } from "../../src/core/catalog/objectIcons";

const DRAWINGS: Readonly<Partial<Record<IconKind, string>>> = { threat, objective, rule };

/** A type's drawing in one colour (its parts keep their opacity); undefined for a kind that has none. */
export function drawingSvg(kind: string, color: string): string | undefined {
  return Object.hasOwn(DRAWINGS, kind)
    ? DRAWINGS[kind as IconKind]?.replace(/#[0-9A-F]{6}/g, color)
    : undefined;
}

/** The same in the page's text, in its kind's colour; hidden from screen readers as every icon is. */
export function drawingIcon(kind: "threat" | "objective" | "rule"): HTMLSpanElement {
  const element = document.createElement("span");
  element.className = "codicon drawing";
  element.setAttribute("aria-hidden", "true");
  element.style.color = `var(${themeColorVariable(OBJECT_ICONS[kind].themeColor)})`;
  const parsed = new DOMParser().parseFromString(drawingSvg(kind, "currentColor") ?? "", "image/svg+xml");
  element.append(document.importNode(parsed.documentElement, true));
  return element;
}
