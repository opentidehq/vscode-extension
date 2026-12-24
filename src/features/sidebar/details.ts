// What the Details view says about the open object besides its relations: its problems, each with the line it
// is about in the query's own colours, and, for a rule, where it runs. vscode-free.
import type { CatalogDeployment, CatalogPlatform } from "../../core/catalog/types";
import { type Frame, frameOf } from "../../core/highlight/frame";
import type { Token } from "../../core/highlight/grammar";
import { frameMarkdown, messageMarkdown } from "../../core/highlight/markdown";
import { platformName } from "../../core/platformNames";
import type { LineSource, Range0 } from "../../core/positions";
import { platformDeployments } from "./deploymentState";
import { branch, type TreeNode } from "./node";

export type ProblemSeverity = "error" | "warning" | "info" | "hint";

/** A diagnostic of the object's file, as VS Code holds it. */
export interface Problem {
  readonly severity: ProblemSeverity;
  readonly message: string;
  readonly code?: string;
  readonly range: Range0;
}

export interface Facts {
  /** Absolute path of the object's file. */
  readonly file: string;
  readonly problems: readonly Problem[];
  /** The file's text, for the lines a problem is about; undefined when it could not be read. */
  readonly lines?: LineSource;
  readonly platforms: readonly CatalogPlatform[];
  readonly deployment: readonly CatalogDeployment[];
  /** The code a message quotes, in tokens. */
  readonly tokens?: (code: string, language: string) => readonly Token[];
}

const SEVERITY: Readonly<Record<ProblemSeverity, { icon: string; color: string; rank: number }>> = {
  error: { icon: "error", color: "problemsErrorIcon.foreground", rank: 0 },
  warning: { icon: "warning", color: "problemsWarningIcon.foreground", rank: 1 },
  info: { icon: "info", color: "problemsInfoIcon.foreground", rank: 2 },
  hint: { icon: "lightbulb", color: "problemsInfoIcon.foreground", rank: 3 },
};

/** The first line of a message, without the backticks a tree row would show as they are. */
export function headline(message: string): string {
  return (message.split("\n")[0] ?? "").replaceAll("`", "'");
}

/** A problem as Markdown: its message and the line it is about, both in the language's colours. */
export function problemMarkdown(
  problem: Problem,
  frame: Frame | undefined,
  tokens: Facts["tokens"] = (code) => [{ kind: "text", text: code }],
): string {
  const language = frame?.language ?? "yaml";
  return [
    `$(${SEVERITY[problem.severity].icon}) ${messageMarkdown(problem.message, (code) => tokens(code, language))}`,
    ...(frame ? [frameMarkdown(frame)] : []),
    [`Line ${problem.range.start.line + 1}`, problem.code ? `\`${problem.code}\`` : ""]
      .filter(Boolean)
      .join(" · "),
  ].join("\n\n");
}

const MAX_PROBLEMS = 50;

/** The Problems group: errors first, then by line. Undefined when the file has none. */
export function problemsNode(facts: Facts, prefix: string): TreeNode | undefined {
  if (facts.problems.length === 0) return undefined;
  const sorted = [...facts.problems].sort(
    (a, b) =>
      SEVERITY[a.severity].rank - SEVERITY[b.severity].rank ||
      a.range.start.line - b.range.start.line ||
      a.range.start.character - b.range.start.character,
  );
  const id = `${prefix}:problems`;
  const worst = SEVERITY[sorted[0]?.severity ?? "info"];
  return branch(
    {
      id,
      label: "Problems",
      description: String(sorted.length),
      icon: worst.icon,
      iconColor: worst.color,
      contextValue: "details.problems",
      tooltip: "What opentide found in this file",
    },
    sorted.slice(0, MAX_PROBLEMS).map((problem, index): TreeNode => {
      const { icon, color } = SEVERITY[problem.severity];
      const { start, end } = problem.range;
      return {
        id: `${id}/${index}`,
        label: headline(problem.message),
        description: `line ${start.line + 1}`,
        tooltipMarkdown: () =>
          problemMarkdown(
            problem,
            facts.lines ? frameOf(facts.lines, problem.range, problem.code) : undefined,
            facts.tokens,
          ),
        tooltipHtml: true,
        icon,
        iconColor: color,
        contextValue: problem.code ? "details.problem" : "details.problem.plain",
        command: {
          command: "opentide.relations.open",
          title: "Go to Problem",
          args: [
            { file: facts.file, line: start.line, inPlace: true, takeFocus: true, range: { start, end } },
          ],
        },
        ...(problem.code
          ? { ref: { kind: "problem", code: problem.code, file: facts.file, problem } as const }
          : {}),
      };
    }),
    "expanded",
  );
}

/** `PRODUCTION`, `inert` for a status that deploys nowhere. */
function statusText(platform: CatalogPlatform | undefined): string {
  if (!platform) return "no block in this rule";
  const inert = platform.strategy?.toUpperCase() === "INERT" || platform.status?.toUpperCase() === "INERT";
  const status = platform.status?.toLowerCase() ?? "";
  return [platform.enabled ? "" : "turned off", status, inert && status !== "inert" ? "not deployed" : ""]
    .filter(Boolean)
    .join(", ");
}

/** The Platforms group of a rule: each platform's status, and the tenants the deployment state records. */
export function platformsNode(facts: Facts, prefix: string, folder: string): TreeNode | undefined {
  const rows = platformDeployments(facts);
  if (rows.length === 0) return undefined;
  const id = `${prefix}:platforms`;
  return branch(
    {
      id,
      label: "Platforms",
      description: String(rows.length),
      icon: "server",
      contextValue: "details.platforms",
      tooltip: "Where this rule runs: its status on each platform, and the tenants it is deployed to",
    },
    rows.map(({ platform, tenants }): TreeNode => {
      const block = facts.platforms.find((p) => p.id === platform);
      const name = platformName(platform);
      const where = tenants.length ? `on ${tenants.join(", ")}` : "";
      return {
        id: `${id}/${platform}`,
        label: name.long,
        description: [statusText(block), where].filter(Boolean).join(" · "),
        tooltip: [
          name.long,
          block?.status ? `Status: ${block.status}${block.strategy ? ` (${block.strategy})` : ""}` : "",
          tenants.length ? `Deployed to ${tenants.join(", ")}` : "No deployment recorded",
        ]
          .filter(Boolean)
          .join("\n"),
        icon: tenants.length ? "cloud" : "circle-outline",
        ...(tenants.length ? { iconColor: "testing.iconPassed" } : {}),
        contextValue: "details.platform",
        ref: { kind: "rulePlatform", folder, file: facts.file, platform },
        command: {
          command: "opentide.relations.open",
          title: "Go to Platform Block",
          args: [{ file: facts.file, line: 0, inPlace: true, takeFocus: true, find: `\n  ${platform}:` }],
        },
      };
    }),
    "expanded",
  );
}
