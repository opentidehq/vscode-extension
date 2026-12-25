// What a screen reader says for a row of a tree. vscode-free.
interface Row {
  label?: string | { label: string } | undefined;
  description?: string | boolean | undefined;
  tooltip?: unknown;
  accessibilityInformation?: { label: string } | undefined;
}

/**
 * Gives `row` its own words: VS Code says a plain-text tooltip in place of the label and the description, so a row
 * with one would not be heard by its name.
 */
export function spoken<T extends Row>(row: T): T {
  if (typeof row.tooltip !== "string" || row.accessibilityInformation) return row;
  const label = typeof row.label === "string" ? row.label : row.label?.label;
  const description = typeof row.description === "string" ? row.description : undefined;
  row.accessibilityInformation = { label: [label, description].filter(Boolean).join(", ") };
  return row;
}
