// The problems of the files the Catalogue shows, counted when a row is drawn and again only when a diagnostics
// event names the file: a key in one rule must not count the problems of a thousand others. vscode-free.
import type { ProblemCount } from "./catalogue";

export class ProblemCounts {
  private readonly counts = new Map<string, ProblemCount>();

  /** `key` gives the spellings of one path one key; `read` counts a file's problems. */
  constructor(
    readonly key: (file: string) => string,
    private readonly read: (file: string) => ProblemCount,
  ) {}

  of(file: string): ProblemCount {
    const key = this.key(file);
    let count = this.counts.get(key);
    if (!count) {
      count = this.read(file);
      this.counts.set(key, count);
    }
    return count;
  }

  /** Count `files` again: the keys of the ones whose numbers differ from what `of` last said. */
  changed(files: Iterable<string>): Set<string> {
    const changed = new Set<string>();
    for (const file of files) {
      const key = this.key(file);
      const old = this.counts.get(key);
      if (!old) continue; // nobody asked, so nothing shows it
      const now = this.read(file);
      if (now.errors === old.errors && now.warnings === old.warnings) continue;
      this.counts.set(key, now);
      changed.add(key);
    }
    return changed;
  }
}
