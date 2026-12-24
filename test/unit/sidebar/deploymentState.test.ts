import * as assert from "node:assert/strict";

import type { CatalogState } from "../../../src/core/catalog/store";
import type { CatalogDeployment, CatalogPlatform } from "../../../src/core/catalog/types";
import { buildCatalogue } from "../../../src/features/sidebar/catalogue";
import {
  activeRuleState,
  deploymentLine,
  isDeployed,
  platformDeployments,
} from "../../../src/features/sidebar/deploymentState";
import { textOf, type TreeNode, walk } from "../../../src/features/sidebar/node";
import { catalog, object, ROOT } from "./fixtures";

const block = (id: string): CatalogPlatform => ({
  id,
  enabled: true,
  status: "PRODUCTION",
  strategy: "RELEASE",
});
const bound = (platform: string, tenant: string, deployed = true): CatalogDeployment => ({
  platform,
  tenant,
  deployed,
  rule_id: "1",
});

describe("sidebar: deployment state", () => {
  it("lists each block in order with its recorded tenants, — where none is recorded", () => {
    const rule = {
      platforms: [block("sentinel"), block("splunk")],
      deployment: [bound("sentinel", "prod")],
    };
    assert.equal(deploymentLine(rule), "Sentinel ✓ prod · Splunk —");
    assert.equal(isDeployed(rule), true);
  });

  it("joins several tenants, once each, in the state's order", () => {
    const rule = {
      platforms: [block("crowdstrike")],
      deployment: [bound("crowdstrike", "prod"), bound("crowdstrike", "dev"), bound("crowdstrike", "prod")],
    };
    assert.equal(deploymentLine(rule), "CrowdStrike ✓ prod, dev");
  });

  it("appends a platform the state records without a block, and skips bindings that are not deployments", () => {
    const rule = {
      platforms: [block("sentinel")],
      deployment: [bound("sysdig", "eu"), bound("sentinel", "prod", false), bound("sentinel", "")],
    };
    assert.deepEqual(platformDeployments(rule), [
      { platform: "sentinel", tenants: [], block: true },
      { platform: "sysdig", tenants: ["eu"], block: false },
    ]);
    assert.equal(deploymentLine(rule), "Sentinel — · Sysdig ✓ eu");
    assert.equal(isDeployed({ platforms: [block("sentinel")], deployment: [] }), false);
  });

  it("is empty for a rule with no platform and no deployment; unknown ids show as they are", () => {
    assert.equal(deploymentLine({ platforms: [], deployment: [] }), "");
    assert.equal(
      deploymentLine({ platforms: [block("acme")], deployment: [bound("acme", "x")] }),
      "acme ✓ x",
    );
  });

  describe("the active rule", () => {
    const rule = object({
      uuid: "r9",
      type: "rule",
      name: "Rule nine",
      file_path: "C:\\repo\\objects\\rules\\nine.yaml",
      platforms: [block("sentinel"), block("splunk")],
      deployment: [bound("sentinel", "prod")],
    });

    it("finds the rule by its file (caseless on Windows) and gives its line and UUID", () => {
      const state = activeRuleState("c:/REPO/objects/rules/nine.yaml", [rule], { loading: false }, true);
      assert.deepEqual(state, {
        kind: "rule",
        uuid: "r9",
        name: "Rule nine",
        text: "Sentinel ✓ prod · Splunk —",
        deployed: true,
      });
      assert.equal(
        activeRuleState("c:/REPO/objects/rules/nine.yaml", [rule], { loading: false }, false).kind,
        "unknown",
      );
    });

    it("says No platforms for a rule without blocks", () => {
      const bare = object({ uuid: "r0", type: "rule", name: "Bare" });
      const state = activeRuleState(bare.file_path ?? "", [bare], { loading: false }, false);
      assert.equal(state.kind === "rule" && state.text, "No platforms");
    });

    it("waits while the catalogue loads, and says why when it cannot", () => {
      assert.deepEqual(activeRuleState("/x.yaml", undefined, { loading: true }, false), { kind: "loading" });
      assert.deepEqual(
        activeRuleState("/x.yaml", undefined, { loading: true, unavailable: "Trust it." }, false),
        {
          kind: "unknown",
          reason: "Trust it.",
        },
      );
      // A new file not in the catalogue yet: loading while a refresh runs, else not a rule.
      assert.deepEqual(activeRuleState("/x.yaml", [rule], { loading: true }, false), { kind: "loading" });
      assert.equal(activeRuleState("/x.yaml", [rule], { loading: false }, false).kind, "unknown");
    });

    it("says why the catalogue failed instead of calling it not loaded", () => {
      assert.deepEqual(
        activeRuleState("/x.yaml", undefined, { loading: false, error: "exit 2: bad toml" }, false),
        {
          kind: "unknown",
          reason: "exit 2: bad toml",
        },
      );
      assert.deepEqual(activeRuleState("/x.yaml", undefined, { loading: true, error: "old" }, false), {
        kind: "loading",
      });
    });

    it("does not take a file that did not load, or a threat, for the rule", () => {
      const broken = object({
        uuid: "r9",
        type: "rule",
        name: "Rule nine",
        load_error: { code: "yaml_parse", message: "bad", line: 2 },
      });
      const state = activeRuleState(broken.file_path ?? "", [broken], { loading: false }, false);
      assert.deepEqual(state, { kind: "unknown", reason: "The file did not load." });
      const threat = object({ uuid: "t9", type: "threat", name: "T" });
      assert.equal(
        activeRuleState(threat.file_path ?? "", [threat], { loading: false }, false).kind,
        "unknown",
      );
    });
  });

  it("the Catalogue tooltip of a rule carries its deployment line", () => {
    const doc = catalog();
    const objects = doc.objects.map((o) =>
      o.uuid === "r1" ? { ...o, deployment: [bound("sentinel", "prod")] } : o,
    );
    const state: CatalogState = {
      folder: ROOT,
      status: "ready",
      catalog: { ...doc, objects },
      source: "cli",
      refreshing: false,
    };
    const model = buildCatalogue({ folders: [{ path: ROOT, name: "repo", state }], groupBy: "chain" });
    let tooltip: string | undefined;
    let threatTooltip: string | undefined;
    walk(model.nodes, (node: TreeNode) => {
      if (node.label === "Suspicious LSASS Access") tooltip ??= textOf(node.tooltipMarkdown);
      if (node.label === "Credential Dumping") threatTooltip ??= textOf(node.tooltipMarkdown);
    });
    assert.ok(tooltip?.includes("Deployed: Sentinel ✓ prod · Splunk —"), tooltip);
    assert.ok(threatTooltip !== undefined && !threatTooltip.includes("Deployed:"), threatTooltip);
  });
});
