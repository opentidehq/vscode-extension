// Saved searches (SPEC §10.3): a name and a query, kept per workspace (workspaceState). vscode-free.

export interface SavedSearch {
  readonly name: string;
  readonly query: string;
}

/** The workspaceState key the list is kept under. */
export const SAVED_SEARCHES_KEY = "opentide.search.savedSearches";
/** The workspaceState key of the Search panel's last query. */
export const PANEL_QUERY_KEY = "opentide.search.panelQuery";

/** At most this many are kept; saving one more drops the oldest. */
export const MAX_SAVED = 50;

/** What workspaceState holds, read defensively: entries without a name or a query are dropped. */
export function parseSaved(value: unknown): SavedSearch[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: SavedSearch[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { name, query } = entry as { name?: unknown; query?: unknown };
    if (typeof name !== "string" || typeof query !== "string") continue;
    const trimmed = name.trim();
    if (!trimmed || !query.trim() || seen.has(trimmed)) continue;
    seen.add(trimmed);
    list.push({ name: trimmed, query: query.trim() });
  }
  return list;
}

/**
 * The list with `entry` saved: one of the same name is replaced in place; a new one goes last, and the
 * oldest go when there are more than `MAX_SAVED`. A blank name or query changes nothing.
 */
export function addSaved(list: readonly SavedSearch[], entry: SavedSearch): SavedSearch[] {
  const name = entry.name.trim();
  const query = entry.query.trim();
  if (!name || !query) return [...list];
  const index = list.findIndex((saved) => saved.name === name);
  if (index >= 0) return list.map((saved, i) => (i === index ? { name, query } : saved));
  return [...list, { name, query }].slice(-MAX_SAVED);
}

export function removeSaved(list: readonly SavedSearch[], name: string): SavedSearch[] {
  return list.filter((saved) => saved.name !== name);
}

/** The name a query is offered under when it is saved: its saved name, else the query itself. */
export function suggestedName(list: readonly SavedSearch[], query: string): string {
  const trimmed = query.trim();
  return list.find((saved) => saved.query === trimmed)?.name ?? trimmed;
}
