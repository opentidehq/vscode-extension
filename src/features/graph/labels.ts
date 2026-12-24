// A node's name in the space its card has: whole words over at most `lines` lines, an ellipsis when it is
// cut. Cytoscape can wrap by itself, but measures character by character, seconds on a large graph's first
// frame. vscode-free and DOM-free: the webview passes the canvas's own measure.

/** The width of a text in the card's font, in the graph's units. */
export type Measure = (text: string) => number;

/** The longest start of `text`, with an ellipsis, that is at most `width` wide. */
function cut(text: string, width: number, measure: Measure): string {
  const chars = [...text];
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(`${chars.slice(0, middle).join("").trimEnd()}…`) <= width) low = middle;
    else high = middle - 1;
  }
  return `${chars.slice(0, low).join("").trimEnd()}…`;
}

/** `text` in at most `lines` lines of `width`, joined with newlines. */
export function fitLabel(text: string, width: number, lines: number, measure: Measure): string {
  const words = text.trim().split(/\s+/);
  const out: string[] = [];
  let at = 0;
  while (at < words.length && out.length < lines) {
    const rest = words.slice(at).join(" ");
    if (measure(rest) <= width) return [...out, rest].join("\n");
    if (out.length === lines - 1) return [...out, cut(rest, width, measure)].join("\n");
    let line = words[at] ?? "";
    let next = at + 1;
    while (next < words.length && measure(`${line} ${words[next]}`) <= width) {
      line = `${line} ${words[next]}`;
      next += 1;
    }
    // One word wider than the card: it is cut where it is, and the rest is in the tooltip.
    if (measure(line) > width) return [...out, cut(rest, width, measure)].join("\n");
    out.push(line);
    at = next;
  }
  return out.join("\n");
}
