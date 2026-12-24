// Tokens of a query or YAML excerpt, by VS Code language id: the grammars are read once each, the first time
// their language is asked for. vscode-free; the core gives features one instance (`ctx.highlight`).
import { linesOf } from "../positions";
import { languageAt } from "./frame";
import { compileGrammar, type Grammar, type GrammarSource, type Token, tokenize } from "./grammar";
import { tokenizeYaml } from "./yaml";

const YAML = /^(?:yaml|opentide-(?:yaml|threat|objective|rule))$/;

/** Past this, an excerpt is shown plain: nobody reads it, and a grammar of regular expressions is not free. */
const MAX_LENGTH = 200_000;

export class Highlighter {
  private readonly grammars = new Map<string, Grammar | undefined>();

  /** `read` gives the text of `syntaxes/<language>.tmLanguage.json`, or undefined when there is none. */
  constructor(private readonly read: (language: string) => string | undefined) {}

  private grammar(language: string): Grammar | undefined {
    if (!this.grammars.has(language)) {
      let grammar: Grammar | undefined;
      try {
        const text = /^[a-z0-9]+$/.test(language) ? this.read(language) : undefined;
        if (text) grammar = compileGrammar(JSON.parse(text) as GrammarSource);
      } catch {
        // A grammar that does not read leaves its language plain.
      }
      this.grammars.set(language, grammar);
    }
    return this.grammars.get(language);
  }

  /** Whether `language` has colours here. */
  knows(language: string): boolean {
    return YAML.test(language) || this.grammar(language) !== undefined;
  }

  /** `code` in tokens; one plain token for a language without a grammar. Their texts join to `code`. */
  tokens(code: string, language: string): Token[] {
    if (code.length > MAX_LENGTH) return [{ kind: "text", text: code }];
    if (YAML.test(language)) {
      const lines = linesOf(code);
      return tokenizeYaml(code, (text, line0) => {
        // From the first line with text: a blank one has no indentation to place it by.
        const first =
          line0 +
          Math.max(
            0,
            text.split("\n").findIndex((line) => line.trim() !== ""),
          );
        const inside = languageAt(lines, first);
        return inside === "yaml" ? undefined : this.tokens(text, inside);
      });
    }
    const grammar = this.grammar(language);
    return grammar ? tokenize(code, grammar) : code ? [{ kind: "text", text: code }] : [];
  }
}
