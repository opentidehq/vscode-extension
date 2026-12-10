// The offer to regenerate templates (SPEC §7, #42): when doctor's `templates_fresh` check says the
// templates are missing or differ from what this opentide writes, a notification offers "opentide:
// Regenerate Templates, Schemas and Snippets", at most once per folder per session. vscode-free.
import { type DoctorCheck, fixArgv } from "./health";

export const TEMPLATES_CHECK = "templates_fresh";

/** The command the notification runs: the new-object feature's `opentide generate templates schemas snippets`. */
export const REGENERATE_COMMAND = "opentide.newObject.regenerateTemplates";

export const REGENERATE_ACTION = "Regenerate Templates, Schemas and Snippets";

/**
 * Doctor's `templates_fresh` check when regenerating fixes it: a warning or failure whose fix is
 * `opentide generate …`. Undefined when it passed, was skipped, or failed for another reason (doctor
 * could not read `lint.toml`: its fix is to edit that file, which regenerating does not do).
 */
export function staleTemplates(checks: readonly DoctorCheck[]): DoctorCheck | undefined {
  return checks.find(
    (c) =>
      c.code === TEMPLATES_CHECK &&
      (c.status === "warn" || c.status === "fail") &&
      fixArgv(c.fix)?.[0] === "generate",
  );
}

/** The notification's text: doctor's message, with the folder's name when the window has several. */
export function templatesNoticeText(check: DoctorCheck, folderName: string | undefined): string {
  const message = check.message.trim().replace(/\.$/, "");
  const where = folderName ? `${folderName}: ` : "";
  return `${where}${message}. Regenerate the templates, schemas and snippets with this opentide?`;
}

/** Remembers the folders already offered in this session, so the offer shows at most once per folder. */
export class OfferedOnce {
  private readonly offered = new Set<string>();

  /** True the first time `folder` is seen, false after. */
  claim(folder: string): boolean {
    if (this.offered.has(folder)) return false;
    this.offered.add(folder);
    return true;
  }
}
