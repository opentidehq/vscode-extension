// The icon and colour of each kind of thing the catalogue holds, the same in every surface: the sidebar's
// tree views, the graph, Find Detection, hovers and CodeLens. vscode-free: a codicon id and a theme colour
// id, which a tree item turns into a ThemeIcon and a webview into `--vscode-<id with . as ->`. An object
// type also has a drawing of its own (`images/objects/<type>-{light,dark}.svg`), which trees, tabs, the
// Explorer, search and the graph draw. The codicon of the same shape stands in where VS Code takes no other
// (`$(flame)` in a hover).

/** Something a surface draws with an icon: an object type, a signal, a technique or a log source. */
export type IconKind = "threat" | "objective" | "rule" | "signal" | "technique" | "logsource";

export interface ObjectIcon {
  /** A codicon id, without `$( )`. */
  readonly codicon: string;
  /** A theme colour id (`charts.red`); in a webview, `var(--vscode-charts-red)`. */
  readonly themeColor: string;
  /** An object type's own drawing: `images/<file>-light.svg` and `images/<file>-dark.svg`. */
  readonly file?: string;
}

/**
 * A threat is a flame, an objective a flag to reach, a rule a shield: three outlines that differ without their
 * colours. VS Code before mid-2025 has no `flag` codicon and leaves its
 * place empty.
 */
export const OBJECT_ICONS: Readonly<Record<IconKind, ObjectIcon>> = {
  threat: { codicon: "flame", themeColor: "charts.red", file: "objects/threat" },
  objective: { codicon: "flag", themeColor: "charts.blue", file: "objects/objective" },
  rule: { codicon: "shield", themeColor: "charts.green", file: "objects/rule" },
  signal: { codicon: "pulse", themeColor: "charts.purple" },
  technique: { codicon: "symbol-event", themeColor: "charts.orange" },
  logsource: { codicon: "database", themeColor: "terminal.ansiCyan" },
};

/** An object of a type this map does not know (a newer schema family). */
export const OTHER_ICON: ObjectIcon = { codicon: "file", themeColor: "foreground" };

const NAMES: Readonly<Record<IconKind, readonly [one: string, many: string]>> = {
  threat: ["Threat", "threats"],
  objective: ["Objective", "objectives"],
  rule: ["Rule", "rules"],
  signal: ["Signal", "signals"],
  technique: ["Technique", "techniques"],
  logsource: ["Log source", "log sources"],
};

function known(kind: string | null | undefined): kind is IconKind {
  return typeof kind === "string" && Object.hasOwn(OBJECT_ICONS, kind);
}

/** The icon of `kind` (an object's `type`, or `signal`, `technique`, `logsource`). */
export function objectIcon(kind: string | null | undefined): ObjectIcon {
  return known(kind) ? OBJECT_ICONS[kind] : OTHER_ICON;
}

/** `Rule`: the kind's name, capitalised, for a header ("Rule · LSASS handle opened"). */
export function kindName(kind: string | null | undefined): string {
  if (known(kind)) return NAMES[kind][0];
  return kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Object";
}

/** `1 rule`, `3 rules`; `objects` for a mix or an unknown kind. */
export function countOf(count: number, kind: string | null | undefined): string {
  if (!known(kind)) return `${count} ${count === 1 ? "object" : "objects"}`;
  return `${count} ${count === 1 ? NAMES[kind][0].toLowerCase() : NAMES[kind][1]}`;
}

/** The CSS variable of a theme colour id: `charts.red` → `--vscode-charts-red`. */
export function themeColorVariable(themeColor: string): string {
  return `--vscode-${themeColor.replaceAll(".", "-")}`;
}
