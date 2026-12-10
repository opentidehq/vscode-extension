import * as assert from "node:assert/strict";

import { type DoctorCheck, parseChecks } from "../../../src/features/sidebar/health";
import {
  OfferedOnce,
  staleTemplates,
  templatesNoticeText,
} from "../../../src/features/sidebar/templatesNotice";

const check = (overrides: Partial<DoctorCheck>): DoctorCheck => ({
  code: "templates_fresh",
  status: "warn",
  message: "2 template(s) missing: threat.yaml, rule.yaml",
  fix: "opentide generate templates schemas snippets",
  subject: null,
  ...overrides,
});

describe("templates notice (#42)", () => {
  it("finds doctor's templates_fresh warning, as opentide 1.x prints it", () => {
    // `opentide --json doctor` (crates/opentide-cli/src/commands/doctor.rs `templates`).
    const checks = parseChecks({
      checks: [
        { code: "configuration", status: "pass", message: "ok", fix: null, subject: null },
        {
          code: "templates_fresh",
          status: "warn",
          message: "1 template(s) differ from what this version generates: rule.yaml",
          fix: "opentide generate templates schemas snippets",
          subject: null,
        },
      ],
    });
    assert.equal(staleTemplates(checks)?.code, "templates_fresh");
  });

  it("offers on a failure too", () => {
    assert.ok(staleTemplates([check({ status: "fail" })]));
  });

  it("offers nothing when the templates pass or the check was skipped", () => {
    assert.equal(staleTemplates([check({ status: "pass", fix: null })]), undefined);
    assert.equal(staleTemplates([check({ status: "skip", fix: null })]), undefined);
    assert.equal(staleTemplates([]), undefined);
  });

  it("offers nothing when regenerating would not fix it (doctor could not read lint.toml)", () => {
    const unreadable = check({
      message: "Templates not compared: unknown key",
      fix: "fix the key lint.toml names, then run opentide doctor again",
    });
    assert.equal(staleTemplates([unreadable]), undefined);
    assert.equal(staleTemplates([check({ fix: null })]), undefined);
  });

  it("ignores other checks with a generate fix", () => {
    assert.equal(staleTemplates([check({ code: "schemas_fresh" })]), undefined);
  });

  it("names the folder only when given one", () => {
    assert.equal(
      templatesNoticeText(check({}), undefined),
      "2 template(s) missing: threat.yaml, rule.yaml. Regenerate the templates, schemas and snippets with this opentide?",
    );
    assert.match(templatesNoticeText(check({ message: "stale." }), "soc"), /^soc: stale\. Regenerate/);
  });

  it("offers at most once per folder", () => {
    const offered = new OfferedOnce();
    assert.equal(offered.claim("/a"), true);
    assert.equal(offered.claim("/a"), false);
    assert.equal(offered.claim("/b"), true);
    assert.equal(offered.claim("/a"), false);
  });
});
