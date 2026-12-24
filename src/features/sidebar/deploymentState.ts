// A rule's deployment state (SPEC §11, #38): `CrowdStrike ✓ prod · SentinelOne —`, from `info catalog`'s
// `platforms[]` and `deployment[]` (opentide reads `.opentide/states/deployment/`). For the Catalogue
// tooltip and the language status item of the active rule. vscode-free.
import type { CatalogDeployment, CatalogPlatform } from "../../core/catalog/types";
import { platformName } from "../../core/platformNames";

export interface DeploymentSubject {
  readonly platforms: readonly CatalogPlatform[];
  readonly deployment: readonly CatalogDeployment[];
}

export interface PlatformDeployment {
  readonly platform: string;
  /** The tenants the deployment state records the rule as deployed to, in the state's order. */
  readonly tenants: readonly string[];
  /** The rule has a block for the platform (false: deployed, but the block is gone). */
  readonly block: boolean;
}

/**
 * One entry per platform: the rule's blocks in their order, then any platform the state records the
 * rule on without a block. Bindings with `deployed: false` or a blank tenant are not deployments.
 */
export function platformDeployments(subject: DeploymentSubject): PlatformDeployment[] {
  const tenants = new Map<string, string[]>();
  for (const binding of subject.deployment) {
    if (!binding.deployed || !binding.tenant) continue;
    const list = tenants.get(binding.platform) ?? [];
    if (!list.includes(binding.tenant)) list.push(binding.tenant);
    tenants.set(binding.platform, list);
  }
  const out: PlatformDeployment[] = [];
  const seen = new Set<string>();
  for (const block of subject.platforms) {
    if (seen.has(block.id)) continue;
    seen.add(block.id);
    out.push({ platform: block.id, tenants: tenants.get(block.id) ?? [], block: true });
  }
  for (const [platform, list] of tenants)
    if (!seen.has(platform)) out.push({ platform, tenants: list, block: false });
  return out;
}

/** `CrowdStrike ✓ prod, dev · SentinelOne —`; empty for a rule with no platform and no deployment. */
export function deploymentLine(subject: DeploymentSubject): string {
  return platformDeployments(subject)
    .map(({ platform, tenants }) =>
      tenants.length
        ? `${platformName(platform).short} ✓ ${tenants.join(", ")}`
        : `${platformName(platform).short} —`,
    )
    .join(" · ");
}

/** What the marks mean, for a tooltip or a status item's detail. */
export const DEPLOYMENT_LEGEND =
  "✓ the tenants opentide's deployment state records the rule on; — none recorded. Platforms that keep no vendor id record no state.";

/** Whether any tenant is recorded. */
export function isDeployed(subject: DeploymentSubject): boolean {
  return platformDeployments(subject).some((p) => p.tenants.length > 0);
}

/** Paths compare with forward slashes, and without case on Windows. */
export function samePath(a: string, b: string, caseless: boolean): boolean {
  const norm = (p: string) => {
    const slashes = p.replaceAll("\\", "/");
    return caseless ? slashes.toLowerCase() : slashes;
  };
  return norm(a) === norm(b);
}

export interface ActiveRuleObject extends DeploymentSubject {
  readonly uuid: string | null;
  readonly type: string | null;
  readonly name: string;
  readonly file_path: string | null;
  readonly load_error: unknown;
}

export type ActiveRuleState =
  | {
      readonly kind: "rule";
      readonly uuid: string;
      readonly name: string;
      readonly text: string;
      readonly deployed: boolean;
    }
  | { readonly kind: "loading" }
  | { readonly kind: "unknown"; readonly reason: string };

/**
 * What the language status item says for the rule file `file`: its deployment line, or why there is
 * none. `objects` is undefined while the folder's catalogue has not loaded.
 */
export function activeRuleState(
  file: string,
  objects: readonly ActiveRuleObject[] | undefined,
  status: { loading: boolean; unavailable?: string | undefined; error?: string | undefined },
  caseless: boolean,
): ActiveRuleState {
  if (!objects) {
    if (status.unavailable) return { kind: "unknown", reason: status.unavailable };
    if (status.error && !status.loading) return { kind: "unknown", reason: status.error };
    return status.loading ? { kind: "loading" } : { kind: "unknown", reason: "The catalogue is not loaded." };
  }
  const at = objects.filter((o) => o.file_path !== null && samePath(o.file_path, file, caseless));
  const rule = at.find((o) => o.load_error === null && o.type === "rule" && o.uuid !== null);
  if (!rule || rule.uuid === null) {
    if (at.some((o) => o.load_error !== null)) return { kind: "unknown", reason: "The file did not load." };
    return status.loading
      ? { kind: "loading" }
      : { kind: "unknown", reason: "Not a rule in the catalogue (saved yet?)." };
  }
  const text = deploymentLine(rule);
  return {
    kind: "rule",
    uuid: rule.uuid,
    name: rule.name,
    text: text || "No platforms",
    deployed: isDeployed(rule),
  };
}
