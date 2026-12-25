// The code a panel shows, in tokens: a panel's page has no grammars, so the host sends each excerpt's tokens
// with the state, by the excerpt's text. vscode-free.
import type { Token } from "./grammar";
import type { Highlighter } from "./highlighter";
import { messageParts } from "./markdown";

/** An excerpt's tokens by its text. A page shows an excerpt that has none as plain code. */
export type CodeTokens = Readonly<Record<string, readonly Token[]>>;

/**
 * The tokens of `code` and of the code quoted in `messages` (`` unknown column `Foo` ``), all in `language`.
 * Nothing for a language without a grammar.
 */
export function codeTokens(
  highlighter: Highlighter,
  language: string | undefined,
  code: readonly (string | null | undefined)[],
  messages: readonly (string | null | undefined)[] = [],
): CodeTokens {
  if (!language || !highlighter.knows(language)) return {};
  const quoted = messages.flatMap((message) =>
    message
      ? messageParts(message)
          .filter((part) => part.code)
          .map((part) => part.text)
      : [],
  );
  const texts = new Set([...code, ...quoted].filter((text): text is string => !!text));
  return Object.fromEntries([...texts].map((text) => [text, highlighter.tokens(text, language)]));
}
