// The ATT&CK matrix panel (SPEC §10.2): tactics as columns, techniques as cells shaded by rule count.
// The grid scrolls in both directions inside its own area, with the tactic headers sticky; a cell's hover
// card names its top rules; a click lists them in the aside. A state update with the same layout patches
// the cells in place (counts, shading) instead of rebuilding the grid.
import { platformName } from "../../src/core/platformNames";
import {
  button,
  emptyState,
  errorState,
  keyHint,
  progressBar,
  segmented,
  spinner,
  toolbar,
} from "../../src/core/webview/kit/components";
import { snapColumn } from "../../src/core/webview/kit/virtual";
import type { VChild } from "../../src/core/webview/kit/vnode";
import type {
  Cell,
  CellDetail,
  Layer,
  MatrixFilters,
  MatrixView,
  ObjectRef,
} from "../../src/features/matrix/model";
import { type MatrixProtocol, type MatrixState, webviewValidators } from "../../src/features/matrix/protocol";
import { restoreUi, type UiState } from "../../src/features/matrix/uistate";
import { addStyles, announce, h, mount, replace, setClass, setText } from "../panels-kit/dom";
import { hideHoverCard, hoverCard, menuButton } from "../panels-kit/menu";
import { PickButton } from "../panels-kit/pick";
import { createChannel, vscodeApi } from "../shared/channel";
import { drawingIcon } from "../shared/drawings";

const channel = createChannel<MatrixProtocol>(webviewValidators);
const root = document.getElementById("root") ?? document.body;

const ui: UiState = restoreUi(vscodeApi().getState());
const persist = () => vscodeApi().setState({ ...ui, focused });

let state: MatrixState | undefined;
let detail: CellDetail | undefined;
/**
 * The focused cell (roving tabindex), as `column:technique`: a technique under two tactics has a cell in
 * each, and the arrow keys move between cells, not techniques.
 */
let focused: string | undefined = ui.focused;
const cellKey = (column: number, id: string) => `${column}:${id}`;
/** The grid's layout key: what decides which cells exist (columns, expanded, hidden, found). */
let layoutKey = "";
let grid: string[][] = [];
/** Every cell shown, by id. */
let cellsById = new Map<string, Cell>();

// The regions, built once.
const header = h("div");
const progress = h("div", { class: "region-progress" });
const legendRegion = h("div");
const message = h("div");
const matrixElement = h("div", {
  id: "matrix",
  class: "matrix",
  attrs: { role: "grid", "aria-label": "ATT&CK matrix", "aria-readonly": "true" },
  on: {
    mouseover: (event) => onHover(event),
    mouseleave: () => hideHoverCard(),
    click: (event) => onCellClick(event),
    keydown: (event) => onKey(event),
    focusin: (event) => {
      const key = (event.target as HTMLElement).closest<HTMLElement>(".cell")?.dataset.k;
      if (key) {
        focused = key;
        persist();
      }
    },
  },
});
const aside = h("aside", {
  id: "detail",
  class: "detail",
  attrs: { "aria-live": "polite", "aria-label": "Technique" },
});
const scroller = h("div", { class: "matrix-scroll" }, [matrixElement]);
let scrollTimer: ReturnType<typeof setTimeout> | undefined;
scroller.addEventListener("scroll", () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    ui.scroll = { left: scroller.scrollLeft, top: scroller.scrollTop };
    persist();
  }, 150);
});
/** The saved scroll offset, applied once, when the first grid is in. */
let scrollRestored = false;
const layout = h("div", { class: "layout" }, [scroller, aside]);
const unknown = h("div");
const placeholder = h("div");
replace(root, header, progress, message, placeholder, layout, unknown, legendRegion);

channel.on("state", (next) => {
  state = next;
  render();
});
channel.on("detail", (next) => {
  detail = next ?? undefined;
  renderDetail();
});
channel.on("focus", (technique) => {
  const parent = technique.split(".")[0] ?? technique;
  if (technique.includes(".") && !ui.expanded.includes(parent)) ui.expanded.push(parent);
  render();
  // The technique's first cell (a technique can sit under several tactics).
  const first = matrixElement.querySelector<HTMLElement>(`.cell[data-id="${CSS.escape(technique)}"]`)?.dataset
    .k;
  focused = first ?? focused;
  focusCell(focused);
});

replace(header, toolbar({ title: "ATT&CK coverage" }));
replace(progress, progressBar({ active: true, label: "Reading the catalogue" }));
layout.hidden = true;
channel.post("ready", undefined);

function render(): void {
  const s = state;
  if (!s) return;
  renderHeader(s);
  replace(
    progress,
    progressBar({ active: s.status === "loading" || s.refreshing, label: "Reading the catalogue" }),
  );
  if (s.status !== "ready" || !s.view) {
    layout.hidden = true;
    replace(legendRegion);
    replace(unknown);
    replace(message);
    replace(placeholder, notReady(s));
    return;
  }
  replace(placeholder);
  layout.hidden = false;
  const view = s.view;
  replace(legendRegion, legend(s.filters));
  replace(message, s.message ? h("div", { class: "ot-callout warning", text: s.message }) : null);
  renderGrid(view, s.filters);
  if (!scrollRestored) {
    scrollRestored = true;
    scroller.scrollLeft = ui.scroll.left;
    scroller.scrollTop = ui.scroll.top;
  }
  renderDetail();
  replace(
    unknown,
    view.unknown.length > 0
      ? h("p", { class: "ot-hint", text: `Not in the Enterprise matrix: ${view.unknown.join(", ")}.` })
      : null,
  );
}

function notReady(s: MatrixState) {
  const action = s.action
    ? { label: s.action.label, run: () => channel.post("action", s.action?.id ?? "") }
    : undefined;
  if (s.status === "loading")
    return h(
      "div",
      { class: "matrix-skeleton", attrs: { "aria-busy": "true", "aria-label": "Reading the catalogue" } },
      Array.from({ length: 8 }, () =>
        h(
          "div",
          { class: "skeleton-column" },
          Array.from({ length: 10 }, () => h("div", { class: "skeleton-cell" })),
        ),
      ),
    );
  if (s.status === "error")
    return errorState({
      title: "Could not read the catalogue",
      ...(s.message ? { body: s.message } : {}),
      ...(action ? { action } : {}),
      onShowOutput: () => channel.post("action", "output"),
    });
  return emptyState({
    icon: s.status === "no-folder" ? "folder" : "info",
    title: s.status === "no-folder" ? "No opentide folder" : "ATT&CK coverage is not available",
    ...(s.message ? { body: s.message } : {}),
    ...(action ? { action } : {}),
  });
}

/** One row: what is covered, then what is shown of it, then the actions. */
function renderHeader(s: MatrixState): void {
  const { view } = s;
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  replace(
    header,
    toolbar({
      title: view ? `${view.covered} of ${view.techniques} techniques covered` : "ATT&CK coverage",
      context: [
        view ? h("span", { class: "ot-hint", text: `by ${plural(view.rules, "rule")}` }) : null,
        s.folders.length > 1 ? pickFolder(s) : null,
        s.refreshing ? h("span", { class: "ot-hint" }, [mount(spinner("Refreshing")), " refreshing"]) : null,
      ],
      label: "Matrix",
      actions: [
        ...(view && s.status === "ready" ? filters(s, view) : []),
        button({
          label: "Refresh",
          variant: "icon",
          icon: "refresh",
          focusKey: "refresh",
          onClick: () => channel.post("action", "refresh"),
        }),
        s.features.navigator
          ? button({
              label: "Export as an ATT&CK Navigator layer",
              variant: "icon",
              icon: "export",
              focusKey: "navigator",
              title: "Export as an ATT&CK Navigator layer (opentide generate exports navigator)",
              onClick: () => channel.post("exportNavigator", undefined),
            })
          : null,
      ],
    }),
  );
}

/** The folder choice: a pick button whose items are the folders, described by their paths. */
function pickFolder(s: MatrixState): HTMLElement {
  const pick = new PickButton({
    label: "Folder",
    title: "Folder",
    placeHolder: "Choose the opentide folder",
    focusKey: "folder",
    onChange: (path) => channel.post("folder", path),
  });
  pick.setItems(
    s.folders.map((f) => ({ value: f.path, label: f.name, description: f.path })),
    s.folder?.path ?? "",
  );
  return pick.element;
}

function setFilters(change: Partial<MatrixFilters>): void {
  if (!state) return;
  const next: MatrixFilters = { ...state.filters, ...change };
  // Optional keys left undefined are dropped, so the message validates.
  const clean = Object.fromEntries(
    Object.entries(next).filter(([, v]) => v !== undefined && v !== ""),
  ) as unknown as MatrixFilters;
  channel.post("filters", clean);
}

/** A choice from a list: a button that opens VS Code's own picker (see panels-kit/pick.ts). */
function select(
  label: string,
  value: string,
  options: readonly [string, string][],
  onChange: (value: string) => void,
): HTMLElement {
  const pick = new PickButton({
    label,
    title: label,
    focusKey: `select:${label}`,
    onChange,
  });
  pick.setItems(
    options.map(([v, text]) => ({ value: v, label: text })),
    value,
  );
  return pick.element;
}

/** The options, plus the filter's own value when the data lacks it, so the select shows what filters. */
function withCurrent(
  values: readonly string[],
  current: string | undefined,
  name: (value: string) => string = (value) => value,
): [string, string][] {
  const options = values.map((v): [string, string] => [v, name(v)]);
  if (current && !values.includes(current)) options.push([current, `${name(current)} (not in this folder)`]);
  return options;
}

/** What the grid shows: the layer, the platform (and tenant, when rules are deployed), a name to find. */
function filters(s: MatrixState, view: MatrixView): VChild[] {
  const f = s.filters;
  // The find box keeps its element (and the caret) across renders.
  const find =
    header.querySelector<HTMLInputElement>("input[type=search]") ??
    h("input", {
      class: "find",
      attrs: {
        type: "search",
        placeholder: "Find technique",
        "aria-label": "Find technique by id or name",
        "data-focus": "find",
      },
      on: {
        input: (event) => {
          ui.find = (event.target as HTMLInputElement).value;
          persist();
          if (state?.view) renderGrid(state.view, state.filters);
        },
      },
    });
  if (find.value !== ui.find) find.value = ui.find;
  const name = (id: string) => platformName(id).short;
  return [
    find,
    segmented({
      name: "layer",
      label: "Layer",
      value: f.layer,
      options: [
        { value: "rules", label: "Rules", title: "Rules only" },
        { value: "planned", label: "+ Planned", title: "Rules, and objectives no rule implements yet" },
        {
          value: "unaddressed",
          label: "+ Unaddressed",
          title: "Rules, planned objectives, and threats with no objective",
        },
      ],
      onChange: (layer) => setFilters({ layer: layer as Layer }),
    }),
    select(
      "Platform",
      f.platform ?? "",
      [["", "All platforms"], ...withCurrent(view.platforms, f.platform, name)],
      (platform) => setFilters({ platform: platform || undefined }),
    ),
    // A set filter must stay clearable, even with nothing to choose from.
    view.tenants.length > 0 || f.tenant
      ? select(
          "Tenant",
          f.tenant ?? "",
          [["", "All tenants"], ...withCurrent(view.tenants, f.tenant)],
          (tenant) => setFilters({ tenant: tenant || undefined }),
        )
      : null,
    viewMenu,
  ];
}

const redraw = () => {
  persist();
  if (state?.view) renderGrid(state.view, state.filters);
};

/** What few change: kept out of the row, one click away. */
const viewMenu = menuButton({
  label: "View options",
  icon: "settings",
  variant: "icon",
  focusKey: "view",
  items: () => {
    const f = state?.filters;
    return [
      {
        label: "Hide techniques with nothing",
        checked: ui.hideEmpty,
        run: () => {
          ui.hideEmpty = !ui.hideEmpty;
          redraw();
        },
      },
      {
        label: "Show technique ids",
        checked: ui.ids,
        run: () => {
          ui.ids = !ui.ids;
          redraw();
        },
      },
      "separator",
      {
        label: "Count techniques inherited from objectives and threats",
        checked: f?.inherited === true,
        run: () => setFilters({ inherited: !f?.inherited }),
      },
      {
        label: "Leave out rules that are only INERT",
        checked: f?.excludeInert === true,
        run: () => setFilters({ excludeInert: !f?.excludeInert }),
      },
    ];
  },
});

const LEVELS = [
  [1, "1"],
  [2, "2–3"],
  [3, "4–9"],
  [4, "10+"],
] as const;

function legend(f: MatrixFilters): HTMLElement {
  return h(
    "div",
    { class: "legend", attrs: { role: "group", "aria-label": "Legend: rules per technique" } },
    [
      h("span", { class: "legend-item" }, [
        h("span", { class: "swatch gap", attrs: { "aria-hidden": "true" } }),
        "No rule",
      ]),
      ...LEVELS.map(([level, text]) =>
        h("span", { class: "legend-item" }, [
          h("span", { class: `swatch level-${level}`, attrs: { "aria-hidden": "true" } }),
          `${text} rule${level === 1 ? "" : "s"}`,
        ]),
      ),
      f.layer !== "rules"
        ? h("span", { class: "legend-item" }, [
            h("span", { class: "codicon codicon-clock planned" }),
            "Planned objective",
          ])
        : null,
      f.layer === "unaddressed"
        ? h("span", { class: "legend-item" }, [
            h("span", { class: "codicon codicon-warning unaddressed" }),
            "Unaddressed threat",
          ])
        : null,
      h("span", { class: "ot-spacer" }),
      mount(keyHint("Enter lists the rules · + and − show sub-techniques")),
    ],
  );
}

function matches(cell: Cell): boolean {
  const needle = ui.find.trim().toLowerCase();
  if (!needle) return true;
  const self = cell.id.toLowerCase().includes(needle) || cell.name.toLowerCase().includes(needle);
  return self || cell.subtechniques.some(matches);
}

const empty = (cell: Cell) => cell.rules === 0 && cell.planned === 0 && cell.unaddressed === 0;

/** The visible cells of a column, in order (expanded sub-techniques under their parent). */
function visible(cells: readonly Cell[]): Cell[] {
  const out: Cell[] = [];
  for (const cell of cells) {
    if (!matches(cell)) continue;
    if (ui.hideEmpty && empty(cell) && cell.subtechniques.every(empty)) continue;
    out.push(cell);
    if (ui.expanded.includes(cell.id))
      out.push(...cell.subtechniques.filter((sub) => !ui.hideEmpty || !empty(sub)));
  }
  return out;
}

/**
 * Build the grid when its layout changed (filters that hide cells, expansion, a new catalogue's shape);
 * otherwise update each cell's counts and shading in place.
 */
function renderGrid(view: MatrixView, f: MatrixFilters): void {
  const columns = view.columns.map((column) => ({ column, cells: visible(column.cells) }));
  setClass(matrixElement, "ids", ui.ids);
  const key = JSON.stringify([
    f.layer,
    columns.map(({ column, cells }) => [column.id, cells.map((c) => c.id)]),
  ]);
  grid = columns.map(({ cells }) => cells.map((c) => c.id));
  cellsById = new Map(columns.flatMap(({ cells }) => cells.map((c) => [c.id, c] as const)));
  const all = grid.flatMap((ids, c) => ids.map((id) => cellKey(c, id)));
  if (!focused || !all.includes(focused)) focused = all[0];
  if (key !== layoutKey) {
    layoutKey = key;
    const hadFocus = matrixElement.contains(document.activeElement);
    replace(
      matrixElement,
      ...columns.map(({ column, cells }, c) =>
        h(
          "section",
          {
            class: "column",
            attrs: {
              role: "row",
              "aria-label": `${column.name}: ${column.covered} of ${column.cells.length} techniques covered`,
            },
          },
          [
            h("h2", { class: "column-title", attrs: { role: "columnheader" } }, [
              h("span", { class: "column-name", text: column.name }),
              h("span", { class: "column-count", text: `${column.covered}/${column.cells.length}` }),
              h("span", { class: "column-bar", attrs: { "aria-hidden": "true" } }, [
                h("span", { class: "column-fill" }),
              ]),
            ]),
            ...cells.map((cell, r) => cellElement(cell, c, r)),
          ],
        ),
      ),
    );
    for (const [index, { column }] of columns.entries()) {
      const fill = matrixElement.children[index]?.querySelector<HTMLElement>(".column-fill");
      if (fill)
        fill.style.width = `${column.cells.length ? Math.round((column.covered / column.cells.length) * 100) : 0}%`;
    }
    if (hadFocus) focusCell(focused);
  }
  for (const element of matrixElement.querySelectorAll<HTMLElement>(".cell")) {
    const cell = cellsById.get(element.dataset.id ?? "");
    if (cell) updateCell(element, cell, f);
  }
}

function cellLabel(cell: Cell, f: MatrixFilters): string {
  const parts = [
    `${cell.id} ${cell.name}`,
    cell.rules === 0 ? "gap, no rule" : `${cell.rules} rule${cell.rules === 1 ? "" : "s"}`,
  ];
  if (f.layer !== "rules" && cell.planned) parts.push(`${cell.planned} planned`);
  if (f.layer === "unaddressed" && cell.unaddressed) parts.push(`${cell.unaddressed} unaddressed`);
  if (cell.subtechniques.length)
    parts.push(
      `${cell.subtechniques.length} sub-techniques, ${ui.expanded.includes(cell.id) ? "expanded" : "collapsed"}`,
    );
  return parts.join(", ");
}

function cellElement(cell: Cell, c: number, r: number): HTMLElement {
  const element = h(
    "div",
    {
      class: `cell${cell.id.includes(".") ? " sub" : ""}`,
      attrs: {
        role: "gridcell",
        tabindex: -1,
        "data-id": cell.id,
        "data-k": cellKey(c, cell.id),
        "data-c": c,
        "data-r": r,
      },
    },
    [
      h("span", { class: "cell-id", text: cell.id }),
      h("span", { class: "cell-name", text: cell.name }),
      h("span", { class: "cell-counts" }, [
        h("span", { class: "count" }),
        h("span", { class: "planned" }),
        h("span", { class: "unaddressed" }),
        cell.subtechniques.length
          ? h("button", {
              class: "expand",
              attrs: { tabindex: -1, "aria-hidden": "true", type: "button" },
            })
          : null,
      ]),
    ],
  );
  return element;
}

/** A cell's counts, shading and state, set in place. */
function updateCell(element: HTMLElement, cell: Cell, f: MatrixFilters): void {
  const expanded = ui.expanded.includes(cell.id);
  for (let level = 0; level <= 4; level++) setClass(element, `level-${level}`, cell.level === level);
  setClass(element, "gap", cell.level === 0);
  setClass(element, "selected", detail?.id === cell.id);
  element.tabIndex = element.dataset.k === focused ? 0 : -1;
  element.setAttribute("aria-label", cellLabel(cell, f));
  element.setAttribute("aria-selected", detail?.id === cell.id ? "true" : "false");
  if (cell.subtechniques.length) element.setAttribute("aria-expanded", String(expanded));
  const count = element.querySelector(".count");
  // A gap is what has no number: twelve zeros in a column hide the one that is not.
  if (count) setText(count, cell.rules > 0 ? String(cell.rules) : "");
  const planned = element.querySelector<HTMLElement>(".planned");
  if (planned) {
    const show = f.layer !== "rules" && cell.planned > 0;
    planned.hidden = !show;
    planned.title = "Planned objectives";
    setText(planned, show ? `◷${cell.planned}` : "");
  }
  const unaddressed = element.querySelector<HTMLElement>(".unaddressed");
  if (unaddressed) {
    const show = f.layer === "unaddressed" && cell.unaddressed > 0;
    unaddressed.hidden = !show;
    unaddressed.title = "Unaddressed threats";
    setText(unaddressed, show ? `!${cell.unaddressed}` : "");
  }
  const expand = element.querySelector<HTMLElement>(".expand");
  if (expand) {
    setText(expand, expanded ? "−" : `+${cell.subtechniques.length}`);
    expand.title = expanded ? "Collapse sub-techniques" : "Expand sub-techniques";
  }
}

function cellFrom(event: Event): HTMLElement | null {
  return (event.target as HTMLElement | null)?.closest<HTMLElement>(".cell") ?? null;
}

function onHover(event: MouseEvent): void {
  const element = cellFrom(event);
  if (!element) {
    hideHoverCard();
    return;
  }
  if (element.dataset.hovered === "1") return;
  for (const other of matrixElement.querySelectorAll<HTMLElement>('[data-hovered="1"]'))
    delete other.dataset.hovered;
  element.dataset.hovered = "1";
  element.addEventListener(
    "mouseleave",
    () => {
      delete element.dataset.hovered;
      hideHoverCard();
    },
    { once: true },
  );
  const cell = cellsById.get(element.dataset.id ?? "");
  if (!cell) return;
  // Inside the grid's area: the card never covers the side list.
  hoverCard(element, () => hoverContent(cell), { bounds: () => scroller.getBoundingClientRect() });
}

function hoverContent(cell: Cell): Node {
  const more = cell.rules - cell.top.length;
  return h("div", { class: "card" }, [
    h("div", { class: "card-title" }, [h("span", { class: "mono", text: cell.id }), ` ${cell.name}`]),
    h("div", {
      class: cell.rules === 0 ? "card-gap" : "card-count",
      text:
        cell.rules === 0 ? "A gap: no rule covers it" : `${cell.rules} rule${cell.rules === 1 ? "" : "s"}`,
    }),
    cell.top.length
      ? h("ul", { class: "card-rules" }, [
          ...cell.top.map((name) => h("li", { text: name })),
          more > 0 ? h("li", { class: "muted", text: `and ${more} more` }) : null,
        ])
      : null,
    state?.filters.layer !== "rules" && cell.planned
      ? h("div", {
          class: "muted",
          text: `${cell.planned} planned objective${cell.planned === 1 ? "" : "s"}`,
        })
      : null,
    h("div", { class: "ot-hint", text: "Click to list them" }),
  ]);
}

function onCellClick(event: MouseEvent): void {
  const element = cellFrom(event);
  const id = element?.dataset.id;
  if (!element || !id) return;
  const key = element.dataset.k;
  if ((event.target as HTMLElement).closest(".expand")) {
    event.stopPropagation();
    toggleExpand(id, undefined, key);
    return;
  }
  focused = key;
  hideHoverCard();
  focusCell(key);
  channel.post("select", id);
}

function toggleExpand(id: string, open?: boolean, key?: string): void {
  const isOpen = ui.expanded.includes(id);
  const want = open ?? !isOpen;
  if (want === isOpen) return;
  ui.expanded = want ? [...ui.expanded, id] : ui.expanded.filter((e) => e !== id);
  persist();
  if (key) focused = key;
  if (state?.view) renderGrid(state.view, state.filters);
  focusCell(focused);
  announce(want ? "Sub-techniques expanded" : "Sub-techniques collapsed");
}

function focusCell(key: string | undefined): void {
  if (!key) return;
  const element = matrixElement.querySelector<HTMLElement>(`.cell[data-k="${CSS.escape(key)}"]`);
  if (!element) return;
  for (const other of matrixElement.querySelectorAll<HTMLElement>('.cell[tabindex="0"]')) other.tabIndex = -1;
  element.tabIndex = 0;
  element.focus({ preventScroll: true });
  // Keep the cell in view inside the grid's own scroll area: vertically below the sticky header, and
  // horizontally with its whole column (a column cut by a few pixels reads "econnaissance").
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  const column = element.closest<HTMLElement>(".column");
  if (column) {
    const box = scroller.getBoundingClientRect();
    const rect = column.getBoundingClientRect();
    const left = snapColumn({
      columnLeft: rect.left - box.left + scroller.scrollLeft,
      columnRight: rect.right - box.left + scroller.scrollLeft,
      scrollLeft: scroller.scrollLeft,
      viewportWidth: scroller.clientWidth,
    });
    if (left !== undefined) scroller.scrollLeft = left;
  }
  focused = key;
}

function focusAt(column: number, row: number): void {
  const id = grid[column]?.[row];
  if (id) focusCell(cellKey(column, id));
}

function onKey(event: KeyboardEvent): void {
  const element = cellFrom(event);
  const id = element?.dataset.id;
  if (!element || !id) return;
  const cell = cellsById.get(id);
  const c = Number(element.dataset.c);
  const r = Number(element.dataset.r);
  const move = (dc: number, dr: number) => {
    let column = c + dc;
    while (column >= 0 && column < grid.length && (grid[column]?.length ?? 0) === 0) column += dc || 1;
    const cells = grid[column];
    if (!cells || cells.length === 0) return;
    const row = dc === 0 ? Math.min(cells.length - 1, Math.max(0, r + dr)) : Math.min(cells.length - 1, r);
    const target = cells[row];
    if (target) focusCell(cellKey(column, target));
  };
  switch (event.key) {
    case "ArrowRight":
      move(1, 0);
      break;
    case "ArrowLeft":
      move(-1, 0);
      break;
    case "ArrowDown":
      move(0, 1);
      break;
    case "ArrowUp":
      move(0, -1);
      break;
    case "PageDown":
      move(0, 10);
      break;
    case "PageUp":
      move(0, -10);
      break;
    case "Home":
      if (event.ctrlKey) focusAt(0, 0);
      else focusAt(c, 0);
      break;
    case "End":
      if (event.ctrlKey) focusAt(grid.length - 1, (grid.at(-1)?.length ?? 1) - 1);
      else focusAt(c, (grid[c]?.length ?? 1) - 1);
      break;
    case "Enter":
    case " ":
      hideHoverCard();
      channel.post("select", id);
      break;
    case "+":
    case "=":
      if (cell?.subtechniques.length) toggleExpand(id, true, element.dataset.k);
      break;
    case "-":
      if (cell?.subtechniques.length) toggleExpand(id, false, element.dataset.k);
      else if (id.includes(".")) {
        const parent = id.split(".")[0] ?? id;
        toggleExpand(parent, false, cellKey(c, parent));
      }
      break;
    case "Escape":
      hideHoverCard();
      if (detail) closeDetail();
      break;
    default:
      return;
  }
  event.preventDefault();
}

/** The codicon of a mark on the grid, as in its legend. */
const mark = (name: string): HTMLElement =>
  h("span", { class: `codicon codicon-${name}`, attrs: { "aria-hidden": "true" } });

function refList(title: string, refs: readonly ObjectRef[], empty_: string, icon: HTMLElement): HTMLElement {
  return h("section", { class: "refs-section" }, [
    h("h3", {}, [icon, ` ${title} `, h("span", { class: "ot-badge", text: String(refs.length) })]),
    refs.length === 0
      ? h("p", { class: "ot-hint", text: empty_ })
      : h(
          "ul",
          { class: "refs" },
          refs.map((ref) =>
            h("li", {}, [
              mount(
                button({
                  label: ref.name,
                  variant: "link",
                  title: `${ref.path}\n${ref.uuid}\nOpens beside the matrix`,
                  onClick: () => channel.post("open", ref.uuid),
                }),
              ),
              h("div", {
                class: "ot-hint",
                text: [...ref.statuses, ref.via === "inherited" ? "inherited" : ""]
                  .filter(Boolean)
                  .join(", "),
                ...(ref.via === "inherited"
                  ? {
                      title:
                        "Inherited: its objective or threat names the technique, the rule itself does not",
                    }
                  : {}),
              }),
            ]),
          ),
        ),
  ]);
}

/** Close the list, and go back to its cell. */
function closeDetail(): void {
  detail = undefined;
  renderDetail();
  focusCell(focused);
  channel.post("select", null);
}
aside.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeDetail();
});

function renderDetail(): void {
  if (!state) return;
  for (const cell of matrixElement.querySelectorAll(".cell.selected")) cell.classList.remove("selected");
  // The grid has the whole panel until a technique is picked.
  aside.hidden = !detail;
  if (!detail) return;
  const d = detail;
  // A technique under several tactics is selected in each.
  for (const selectedCell of matrixElement.querySelectorAll(`.cell[data-id="${CSS.escape(d.id)}"]`)) {
    selectedCell.classList.add("selected");
    selectedCell.setAttribute("aria-selected", "true");
  }
  const f = state.filters;
  replace(
    aside,
    h("div", { class: "detail-head" }, [
      h("div", { class: "detail-name" }, [
        h("h2", { text: d.name }),
        h("div", { class: "mono muted", text: d.id }),
      ]),
      mount(button({ label: "Close", variant: "icon", icon: "close", onClick: closeDetail })),
    ]),
    refList("Rules", d.rules, "No rule covers it: a gap.", drawingIcon("rule")),
    f.layer !== "rules"
      ? refList("Planned objectives", d.planned, "No objective without rules names it.", mark("clock"))
      : null,
    f.layer === "unaddressed"
      ? refList(
          "Unaddressed threats",
          d.unaddressed,
          "No threat without an objective names it.",
          mark("warning"),
        )
      : null,
    h("div", { class: "ot-bar" }, [
      state.features.search
        ? mount(
            button({
              label: "Open in search",
              variant: "secondary",
              icon: "search",
              onClick: () => channel.post("search", d.id),
            }),
          )
        : null,
      state.features.newObjective
        ? mount(
            button({
              label: "New objective…",
              variant: "secondary",
              icon: "add",
              title: "opentide new objective: add this technique to it once it is written",
              onClick: () => channel.post("newObjective", d.id),
            }),
          )
        : null,
    ]),
  );
}

addStyles(`
.region-progress { margin: 0 calc(-1 * var(--ot-space-4)); }
.find { width: 11em; }
.legend { display: flex; flex-wrap: wrap; gap: var(--ot-space-1) var(--ot-space-3); align-items: center; padding: var(--ot-space-1) 0;
  color: var(--ot-muted); font-size: var(--ot-font-sm); }
.legend .ot-spacer { flex: 1; }
.legend-item { display: inline-flex; gap: var(--ot-space-1); align-items: center; }
#root { display: flex; flex-direction: column; height: calc(100vh - var(--ot-space-4)); }
.layout { display: flex; align-items: stretch; flex: 1; min-height: 240px; margin: 0 calc(-1 * var(--ot-space-4)); border-bottom: 1px solid var(--ot-border); }
.matrix-scroll { flex: 1; min-width: 0; overflow: auto;
  scroll-padding: 40px 4px 8px 4px; }
.matrix { display: flex; gap: var(--ot-space-2); padding: 0 var(--ot-space-4) var(--ot-space-2); width: max-content; min-width: 100%; box-sizing: border-box; }
.column { display: flex; flex-direction: column; gap: 2px; flex: 1 0 148px; width: 148px; min-width: 0; }
.matrix.ids .column { flex-basis: 184px; width: 184px; }
.ot-kit .column-title { position: sticky; top: 0; z-index: 3; display: grid; grid-template-columns: 1fr auto; gap: 2px var(--ot-space-1);
  margin: 0 0 var(--ot-space-1); padding: var(--ot-space-1) 2px; font-size: var(--ot-font-sm);
  background: var(--vscode-editor-background); border-bottom: 1px solid var(--ot-border); }
.column-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.column-count { color: var(--ot-muted); font-weight: normal; font-variant-numeric: tabular-nums; }
.column-bar { grid-column: 1 / -1; height: 3px; border-radius: 2px; background: var(--ot-border); overflow: hidden; }
.column-fill { display: block; height: 100%; background: var(--vscode-charts-green); }
.cell { display: flex; align-items: center; gap: var(--ot-space-1); padding: 0 var(--ot-space-1) 0 6px; border-radius: var(--ot-radius-1);
  cursor: pointer; border: 1px solid transparent; font-size: var(--ot-font-sm); height: 22px; box-sizing: border-box; }
.cell:hover { border-color: var(--ot-focus); }
.cell:focus-visible { outline: 2px solid var(--ot-focus); outline-offset: 1px; }
.cell.selected { outline: 2px solid var(--ot-focus); outline-offset: -1px; }
.cell.sub { margin-left: 10px; }
.cell-id { display: none; flex: 0 0 auto; font-family: var(--vscode-editor-font-family); font-size: var(--ot-font-xs); color: var(--ot-muted); }
.matrix.ids .cell-id { display: inline; }
.cell-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cell-counts { flex: 0 0 auto; display: flex; align-items: center; gap: var(--ot-space-1); }
.count { font-weight: 600; font-variant-numeric: tabular-nums; }
.cell .expand { padding: 0 4px; min-height: 0; font-size: var(--ot-font-xs); line-height: 14px; border-radius: var(--ot-radius-1);
  color: inherit; opacity: 0.65; background: transparent; border: 1px solid transparent; }
.cell .expand:hover { opacity: 1; border-color: currentcolor; }
.cell.gap { color: var(--ot-muted); }
.cell.gap, .swatch.gap { background: color-mix(in srgb, var(--ot-border) 28%, transparent); }
.level-1 { background: color-mix(in srgb, var(--vscode-charts-green) 18%, var(--vscode-editor-background)); }
.level-2 { background: color-mix(in srgb, var(--vscode-charts-green) 34%, var(--vscode-editor-background)); }
.level-3 { background: color-mix(in srgb, var(--vscode-charts-green) 52%, var(--vscode-editor-background)); }
.level-4 { background: color-mix(in srgb, var(--vscode-charts-green) 70%, var(--vscode-editor-background)); }
.vscode-high-contrast .cell.gap { border: 1px dashed var(--ot-border); }
.vscode-high-contrast .cell.level-1 { border-width: 1px; border-color: var(--vscode-charts-green); }
.vscode-high-contrast .cell.level-2, .vscode-high-contrast .cell.level-3 { border-width: 2px; border-color: var(--vscode-charts-green); }
.vscode-high-contrast .cell.level-4 { border-width: 3px; border-color: var(--vscode-charts-green); }
.vscode-high-contrast .cell[class*="level-"]:not(.gap) { background: transparent; }
.vscode-high-contrast .cell.gap { background: none; }
.vscode-high-contrast .swatch.level-1 { border: 1px solid var(--vscode-charts-green); background: transparent; }
.vscode-high-contrast .swatch.level-2, .vscode-high-contrast .swatch.level-3 { border: 2px solid var(--vscode-charts-green); background: transparent; }
.vscode-high-contrast .swatch.level-4 { border: 3px solid var(--vscode-charts-green); background: transparent; }
.planned { color: var(--vscode-charts-yellow); }
.unaddressed { color: var(--ot-error); font-weight: 600; }
.swatch { display: inline-block; width: 16px; height: 12px; border-radius: 2px; border: 1px solid var(--ot-border); box-sizing: border-box; }
.detail { flex: 0 0 300px; overflow: auto; border-left: 1px solid var(--ot-border); padding: var(--ot-space-2) var(--ot-space-3);
  background: var(--vscode-sideBar-background, var(--vscode-editor-background)); }
.detail-head { display: flex; align-items: flex-start; gap: var(--ot-space-2); margin-bottom: var(--ot-space-2); }
.detail-name { flex: 1; min-width: 0; }
.detail-head h2 { margin: 0; }
[hidden] { display: none !important; }
.refs-section h3 { display: flex; align-items: center; gap: var(--ot-space-1); }
.refs { list-style: none; padding: 0; margin: 0; }
.refs li { margin: var(--ot-space-1) 0; }
.card-title { font-weight: 600; margin-bottom: 2px; }
.card-count { font-weight: 600; color: var(--ot-ok); }
.card-gap { color: var(--ot-muted); }
.card-rules { margin: var(--ot-space-1) 0; padding-left: 18px; }
.matrix-skeleton { display: flex; gap: var(--ot-space-1); flex: 1; overflow: hidden; }
.skeleton-column { display: flex; flex-direction: column; gap: 2px; width: 148px; }
.skeleton-cell { height: 22px; border-radius: 2px; background: var(--ot-border); opacity: 0.35; animation: ot-pulse 1.4s ease-in-out infinite; }
@media (max-width: 720px) { #root { height: auto; } .layout { flex-direction: column; flex: none; } .matrix-scroll { height: 55vh; flex: none; }
  .detail { flex: none; max-height: 45vh; border-left: none; border-top: 1px solid var(--ot-border); } }
`);
